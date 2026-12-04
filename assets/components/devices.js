import { LitElement, html, svg, nothing } from "lit";
import { repeat } from 'lit/directives/repeat.js';
import { live } from 'lit/directives/live.js';
import { Task } from '@lit/task';
import { timeAgo } from './timeago.js';
import { ICONS } from './icons.js';

const LAN_HELP_URL = 'https://github.com/fleshinachair/govee2mqtt-revived/blob/main/docs/LAN.md';

// Icons for devices whose model has none of its own
const TYPE_ICONS = {
  'devices.types.light': 'mdi:lightbulb',
  'devices.types.air_purifier': 'mdi:air-purifier',
  'devices.types.thermometer': 'mdi:thermometer',
  'devices.types.socket': 'mdi:power-socket-uk',
  'devices.types.sensor': 'mdi:motion-sensor',
  'devices.types.heater': 'mdi:heat-wave',
  'devices.types.humidifier': 'mdi:air-humidifier',
  'devices.types.dehumidifier': 'mdi:water-percent',
  'devices.types.ice_maker': 'mdi:snowflake',
  'devices.types.aroma_diffuser': 'mdi:air-humidifier',
  'devices.types.fan': 'mdi:fan',
  'devices.types.kettle': 'mdi:kettle',
  'devices.types.air_quality_monitor': 'mdi:molecule-co2',
};

// Types that only report, so there is nothing to switch
const NO_POWER = new Set([
  'devices.types.thermometer',
  'devices.types.sensor',
  'devices.types.air_quality_monitor',
]);

// Types without a light whose colour could be chosen
const NO_COLOR = new Set([
  ...NO_POWER,
  'devices.types.socket',
  'devices.types.kettle',
]);

const SOURCES = {
  'LAN API': 'Local network',
  'AWS IoT API': 'Govee cloud (live updates)',
  'PLATFORM API': 'Govee cloud (API key)',
};

export class DeviceList extends LitElement {
  timer;
  deviceList;

  static properties = {
    id: { type: String },
    label: { type: String },
    value: { type: String },
  };

  constructor() {
    super();
    this.value = "";
  }

  _deviceListTask = new Task(this, {
    task: async ([], {signal}) => {
      const response = await fetch('../api/devices', {signal});
      if (!response.ok) {
        throw new Error(response.status);
      }
      return response.json();
    },
    args: () => []
  });

  render() {
    return this._deviceListTask.render({
      pending: () => {
        if (this.deviceList === undefined) {
          return html`<p>Loading devices...</p>`;
        }
        return this._render_device_list(this.deviceList);
      },
      complete: (devices) => {
        this.deviceList = devices;
        return this._render_device_list(this.deviceList);
      }
    });
  }

  // This causes the element to appear in the normal DOM which gives it
  // access to the imported bootstrap CSS
  // https://stackoverflow.com/a/58462176/149111
  createRenderRoot() {
    return this;
  }

  ensureTimerStarted() {
    if (this.timer === undefined) {
      this.timer = setInterval(() => {
        this._deviceListTask.run();
      }, 5000);
    }
  }

  ensureTimerStopped() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.ensureTimerStopped();
  }

  connectedCallback() {
    super.connectedCallback();
    this.ensureTimerStarted();
  }

  _set_power_on(e) {
    const device_id = e.target.dataset.id;
    const power = e.target.checked ? 'on' : 'off';
    fetch(`../api/device/${device_id}/power/${power}`);
  }

  _set_color(e) {
    const device_id = e.target.dataset.id;
    const color = encodeURIComponent(e.target.value);
    console.log(`color will change to ${color}`);
    fetch(`../api/device/${device_id}/color/${color}`);
  }

  _render_summary(devices) {
    const count = devices.length;
    const local = devices.filter((item) => item.lan_active).length;
    const mqtt = devices.some((item) => item.mqtt_connected);
    // The cloud is only worth mentioning to people who gave us an API key
    const apiConfigured = devices.some((item) => item.api_configured);
    const api = devices.filter((item) => item.api_available).length;

    return html`
      <p class="device-summary text-body-secondary">
        <span>${count} ${count === 1 ? 'device' : 'devices'}</span>
        <span>${local} on your local network</span>
        ${apiConfigured ? html`<span>${api} listed by your API key</span>` : nothing}
        <span class="device-state ${mqtt ? 'is-good' : 'is-bad'}">${mqtt ? 'MQTT connected' : 'MQTT not connected'}</span>
      </p>`;
  }

  _room_groups(devices) {
    const groups = new Map();
    for (const item of devices) {
      const room = item.room || 'Unassigned';
      if (!groups.has(room)) {
        groups.set(room, []);
      }
      groups.get(room).push(item);
    }
    return [...groups.entries()];
  }

  // A tile in the light's current colour, grey when it is off
  _render_icon(item) {
    const path = ICONS[item.icon] ?? ICONS[TYPE_ICONS[item.device_type]] ?? ICONS['mdi:lightbulb'];
    const state = item.state;
    let style = nothing;

    if (state && (state.light_on ?? state.on) && !NO_COLOR.has(item.device_type)) {
      let {r, g, b} = state.color;
      if (r + g + b === 0) {
        // Showing a white temperature rather than a colour
        [r, g, b] = [255, 214, 170];
      }
      const dark = 0.299 * r + 0.587 * g + 0.114 * b > 150;
      style = `background-color: rgb(${r}, ${g}, ${b}); color: ${dark ? '#000' : '#fff'}`;
    }

    return html`
      <span class="device-icon" style=${style}>
        <svg viewBox="0 0 24 24" aria-hidden="true">${svg`<path fill="currentColor" d=${path}></path>`}</svg>
      </span>`;
  }

  _summarize_state(item) {
    const state = item.state;
    if (!state) {
      return 'Waiting for the first reading';
    }
    if (NO_POWER.has(item.device_type)) {
      return 'Sensor';
    }
    if (!state.on) {
      return 'Off';
    }
    const parts = ['On'];
    if (item.device_type === 'devices.types.light') {
      parts.push(`${state.brightness}%`);
    }
    if (state.scene) {
      parts.push(state.scene);
    }
    return parts.join(' · ');
  }

  // One line of words where there used to be a row of badges
  _render_status(item) {
    if (!item.state) {
      return html`<a class="device-state is-bad" href=${LAN_HELP_URL} target="_blank" rel="noopener">No status yet: help</a>`;
    }
    const source = `Latest status from: ${SOURCES[item.state.source] ?? item.state.source}`;
    const offline = item.cloud_online === false;
    const label = offline ? 'Offline in Govee cloud' : item.lan_active ? 'Local network' : 'Govee cloud';

    return html`
      <span class="device-state ${offline ? 'is-bad' : 'is-good'}" title=${source}>${label}</span>
      ${item.api_configured && !item.api_available
        ? html`<div class="small text-body-secondary">Not listed by your API key</div>`
        : nothing}`;
  }

  _render_item = (item) => {
    const color_value = (item.state?.color.r << 16) | (item.state?.color.g << 8) | (item.state?.color.b);
    const rgb_hex = `#${color_value.toString(16).padStart(6, '0')}`;

    const updated = item.state ?
      html`${timeAgo(new Date(item.state.updated))}` : html``;

    const power_switch = NO_POWER.has(item.device_type) ? nothing : html`
      <span class="form-switch"><input
        data-id=${item.id}
        class="form-check-input"
        type="checkbox"
        role="switch"
        aria-label="Power for ${item.name}"
        @click=${this._set_power_on}
        .checked=${live(Boolean(item.state?.on))}
      ></span>`;

    const color_picker = NO_COLOR.has(item.device_type) ? nothing : html`
      <input
        class="form-control form-control-color"
        data-id=${item.id}
        aria-label="Color for ${item.name}"
        @change=${this._set_color}
        type="color"
        value=${rgb_hex}>`;

    return html`
      <tr class="device-row ${item.state ? '' : 'table-warning'}">
        <td>
          <div class="device-name">
            ${this._render_icon(item)}
            <div>
              <div>${item.name}</div>
              <div class="small text-body-secondary">${this._summarize_state(item)}</div>
            </div>
          </div>
        </td>
        <td>${item.ip}</td>
        <td>${item.sku}</td>
        <td>${power_switch}</td>
        <td>${color_picker}</td>
        <td><tt>${item.id}</tt></td>
        <td style="width: 10em">${updated}</td>
        <td>${this._render_status(item)}</td>
      </tr>`;
  }

  _render_device_list = (devices) => {
    const groups = this._room_groups(devices);
    // Without rooms there is nothing to tell apart, so no heading
    const headings = groups.length > 1 || groups.some(([room]) => room !== 'Unassigned');

    return html`
      ${this._render_summary(devices)}
      ${repeat(groups, ([room]) => room, ([room, items]) => html`
        <section class="device-room-section mb-4">
          ${headings ? html`<h2>${room}</h2>` : nothing}
          <div class="table-responsive">
            <table class="table table-sm align-middle">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">IP</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Power</th>
                  <th scope="col">Color</th>
                  <th scope="col">ID</th>
                  <th scope="col">Last Updated</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                ${repeat(items, (item) => item.id, this._render_item)}
              </tbody>
            </table>
          </div>
        </section>
      `)}`;
  }
}

customElements.define("gv-device-list", DeviceList);
