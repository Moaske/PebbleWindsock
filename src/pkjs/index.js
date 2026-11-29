// WindSock - PebbleKit JS companion
//
// On each REQUEST from the watch:
//   1. Data source "auto" (default): ask the OpenMeteo plugin (installed in the
//      Pebble app) for the forecast. If the plugin is missing, too old, slow or
//      failing, fall through to step 2 - the app never depends on the plugin.
//   2. Direct: GPS -> reverse-geocode (BigDataCloud) + Open-Meteo forecast
//      (Global model, or KNMI for the Benelux).
// Either way ONE AppMessage goes back to the watch, and every stage has a
// watchdog so something is always sent.
//
// Settings page: Clay (see config.js), driven manually so values can also be
// kept in localStorage in the same shape as before.

var Clay = require('@rebble/clay');
var buildClayConfig = require('./config');

var GPS_TIMEOUT_MS = 20000;
var FETCH_TIMEOUT_MS = 18000;
var PLUGIN_WAIT_MS = 6000;               // how long to wait for the plugin before falling back
var PLUGIN_MAX_AGE_MS = 35 * 60 * 1000;  // plugin refreshes every ~30 min; older data is not reused
var PLUGIN_RETRY_AFTER_ERROR_MS = 5 * 60 * 1000;

var PLUGIN_UUID = '25dadbd3-f061-44c3-b6c2-5d657aa9d2d0';
var PLUGIN_URL = 'https://apps.repebble.com/openmeteo_13d06d4a933e4bbab47c8756';

var DEFAULT_WIND_MODEL = 'auto';   // 'auto' = plugin when available, else Global direct
var DEFAULT_WIND_UNIT = 'kmh';     // 'auto' = same as the Pebble app (plugin only)
var WIND_UNIT_CODES = { kmh: 0, mph: 1, ms: 2, kts: 3 }; // must match watch-side WIND_UNIT_SUFFIX order

// ---------------------------------------------------------------- storage

function lsGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
}

// Clay wants a storage object; wrap localStorage so a flaky WebView (some iOS
// versions) degrades to memory instead of breaking the settings page.
var clayStorage = (function () {
  var mem = {};
  return {
    getItem: function (k) {
      try { var v = localStorage.getItem(k); if (v !== null) return v; } catch (e) { /* fall through */ }
      return mem.hasOwnProperty(k) ? mem[k] : null;
    },
    setItem: function (k, v) {
      mem[k] = String(v);
      try { localStorage.setItem(k, v); } catch (e) { /* memory copy is enough */ }
    },
    removeItem: function (k) {
      delete mem[k];
      try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
    },
    clear: function () { mem = {}; }
  };
})();

// ---------------------------------------------------------------- settings

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function getWindModelSetting() {
  var v = lsGet('wind_model');
  return (v === 'global' || v === 'benelux' || v === 'auto') ? v : DEFAULT_WIND_MODEL;
}

function getWindUnitSetting() {
  var v = lsGet('wind_unit');
  return (v === 'kmh' || v === 'mph' || v === 'ms' || v === 'kts' || v === 'auto') ? v : DEFAULT_WIND_UNIT;
}

function getThemeSetting() {
  return lsGet('theme') === 'dark' ? 'dark' : 'light';
}

// The concrete unit to use: an explicit choice, or (for "Same as Pebble app")
// the unit most recently reported by the plugin, or km/h if none seen yet.
function effectiveUnit(unitSetting, pluginUnitText) {
  if (unitSetting !== 'auto') return unitSetting;
  var fromPlugin = unitFromText(pluginUnitText);
  if (fromPlugin) {
    lsSet('last_plugin_unit', fromPlugin);
    return fromPlugin;
  }
  var last = lsGet('last_plugin_unit');
  return (last === 'mph' || last === 'ms' || last === 'kts') ? last : 'kmh';
}

// "12 km/h", "7 mph", "5 knots", "3 m/s" -> kmh / mph / kts / ms
function unitFromText(text) {
  if (!text) return null;
  var t = String(text).toLowerCase();
  if (t.indexOf('km/h') !== -1 || t.indexOf('kph') !== -1) return 'kmh';
  if (t.indexOf('mph') !== -1) return 'mph';
  if (t.indexOf('m/s') !== -1) return 'ms';
  if (t.indexOf('kn') !== -1 || t.indexOf('kt') !== -1) return 'kts';
  return null;
}

function unitLabel(unit) {
  return unit === 'mph' ? 'mph' : unit === 'ms' ? 'm/s' : unit === 'kts' ? 'kts' : 'km/h';
}

// "Strong wind warning" threshold slots - clean round numbers per unit
// (roughly equivalent, same approach as the graph's per-unit mark tables)
// rather than exact conversions of 30/35/40/45/50 km/h.
var WARN_OPTIONS_KMH = [30, 35, 40, 45, 50];
var WARN_OPTIONS_MPH = [19, 22, 25, 28, 31];
var WARN_OPTIONS_MS  = [8, 10, 11, 13, 14];
var WARN_OPTIONS_KTS = [16, 19, 22, 24, 27];

function warnOptionsForUnit(unit) {
  if (unit === 'mph') return WARN_OPTIONS_MPH;
  if (unit === 'ms') return WARN_OPTIONS_MS;
  if (unit === 'kts') return WARN_OPTIONS_KTS;
  return WARN_OPTIONS_KMH;
}

// Stored as an index (0-4) into the option table, or -1 for "None" - this
// keeps the setting unit-agnostic, so switching units later re-displays the
// same slot using that unit's own clean numbers.
function getWarnIndexSetting(key) {
  var v = parseInt(lsGet(key), 10);
  return (v >= 0 && v <= 4) ? v : -1;
}

function warnThresholdValue(key, unit) {
  var idx = getWarnIndexSetting(key);
  if (idx === -1) return -1;
  return warnOptionsForUnit(unit)[idx];
}

// ---------------------------------------------------------------- unit conversion

// Direct Open-Meteo is requested in km/h; the plugin delivers m/s. The phone
// converts once, so the watch never needs to know about units.
function convertFromKmh(valueKmh, unit) {
  if (unit === 'mph') return valueKmh * 0.621371;
  if (unit === 'ms') return valueKmh / 3.6;
  if (unit === 'kts') return valueKmh * 0.539957;
  return valueKmh;
}

function convertFromMs(valueMs, unit) {
  return convertFromKmh(valueMs * 3.6, unit);
}

// ---------------------------------------------------------------- sending

function sendError(code) {
  Pebble.sendAppMessage(
    { 'ERROR': code },
    function () {},
    function (e) { console.log('Failed to send error: ' + JSON.stringify(e)); }
  );
}

function sendForecast(payload, name, unit, modelCode) {
  var message = {
    'FORECAST_DATA': payload,
    'LOCATION_NAME': name || 'Unknown location',
    'WIND_UNIT': WIND_UNIT_CODES[unit],
    'MODEL_TYPE': modelCode,
    'WARN_GUST_THRESHOLD': warnThresholdValue('warn_gust_index', unit),
    'WARN_HIGH_THRESHOLD': warnThresholdValue('warn_high_index', unit),
    'DARK_MODE': getThemeSetting() === 'dark' ? 1 : 0
  };
  Pebble.sendAppMessage(
    message,
    function () { console.log('Forecast sent'); },
    function (e) { console.log('Send failed: ' + JSON.stringify(e)); }
  );
}

// ---------------------------------------------------------------- plugin source

var PLUGIN_PROPERTIES = [
  'name', 'utc_offset', 'wind_speed',
  'hourly_wind_speed_10m', 'hourly_wind_direction_10m',
  'hourly_wind_gusts', 'hourly_wind_speed_120m'
];

var plugin = {
  subscribed: false,
  latest: null,        // parsed plugin data (see parsePluginData)
  latestAt: 0,
  lastErrorAt: 0,
  waiters: []
};

// 'ok' | 'outdated' | 'missing' | 'error' | 'unsupported' - remembered so the
// settings page can show it and offer the right button.
function setPluginStatus(status, detail) {
  lsSet('plugin_status', status);
  lsSet('plugin_status_detail', detail || '');
}

function getPluginStatus() {
  var s = lsGet('plugin_status');
  return (s === 'ok' || s === 'outdated' || s === 'missing' || s === 'error' || s === 'unsupported') ? s : 'unknown';
}

function flushWaiters(result) {
  var list = plugin.waiters;
  plugin.waiters = [];
  for (var i = 0; i < list.length; i++) {
    list[i](result);
  }
}

// One hourly series from the plugin: {start, step, values}, or null.
function readSeries(props, name) {
  var prop = props[name];
  if (!prop) return null;
  var s = prop.series || prop;
  var nv = s.numericValue;
  if (!nv || !nv.values || !nv.values.length) return null;
  var start = typeof s.start === 'number' ? s.start : prop.start;
  if (typeof start !== 'number') {
    // The plugin's hourly series begin at local midnight today.
    var midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    start = Math.round(midnight.getTime() / 1000);
  }
  return { start: start, step: s.stepSec || prop.stepSec || 3600, values: nv.values };
}

function textOf(prop) {
  return prop && prop.shortText && prop.shortText.text ? prop.shortText.text : null;
}

// Returns parsed data, or null when the plugin answered but lacks what
// WindSock needs (an older plugin version without hourly 10 m wind).
function parsePluginData(data) {
  var inst = data && data.instances && data.instances[0];
  if (!inst || !inst.properties) return null;
  var props = inst.properties;

  var parsed = {
    name: textOf(props.name),
    unitText: textOf(props.wind_speed),
    offsetMin: props.utc_offset && props.utc_offset.numericValue ? props.utc_offset.numericValue.value : null,
    w10: readSeries(props, 'hourly_wind_speed_10m'),
    dir: readSeries(props, 'hourly_wind_direction_10m'),
    gust: readSeries(props, 'hourly_wind_gusts'),
    w120: readSeries(props, 'hourly_wind_speed_120m')
  };
  if (!parsed.w10 || !parsed.dir || !parsed.gust || !parsed.w120) return null;
  return parsed;
}

function handlePluginData(data) {
  var parsed = null;
  try {
    parsed = parsePluginData(data);
  } catch (e) {
    console.log('Plugin data parse error: ' + e);
  }
  if (!parsed) {
    console.log('OpenMeteo plugin answered, but without hourly 10 m wind - update the plugin');
    setPluginStatus('outdated');
    plugin.latest = null;
    flushWaiters(null);
    return;
  }
  setPluginStatus('ok');
  plugin.latest = parsed;
  plugin.latestAt = Date.now();
  flushWaiters(parsed);
}

function handlePluginError(err) {
  var code = (err && err.code) || 'UNKNOWN';
  var message = (err && err.message) || '';
  console.log('OpenMeteo plugin error: ' + code + ' ' + message);
  plugin.subscribed = false;   // allow a fresh subscribe later
  plugin.lastErrorAt = Date.now();
  plugin.latest = null;
  if (/open-meteo|network|timeout/i.test(message)) {
    // The plugin is installed but could not reach the internet: not a
    // "missing plugin" case, so leave the remembered status alone.
  } else if (code === 'PERMISSION_DENIED') {
    setPluginStatus('error', code);
  } else {
    setPluginStatus('missing', code);
  }
  flushWaiters(null);
}

function pluginSupported() {
  return typeof Pebble.subscribeToSource === 'function';
}

function ensurePluginSubscription() {
  if (plugin.subscribed) return;
  if (!pluginSupported()) {
    setPluginStatus('unsupported');
    return;
  }
  plugin.subscribed = true;
  try {
    Pebble.subscribeToSource({
      plugin: PLUGIN_UUID,
      category: 'weather',
      item: 'location',
      properties: PLUGIN_PROPERTIES,
      onData: handlePluginData,
      onError: handlePluginError
    });
  } catch (e) {
    console.log('subscribeToSource threw: ' + e);
    plugin.subscribed = false;
    plugin.lastErrorAt = Date.now();
    setPluginStatus('missing', 'EXCEPTION');
  }
}

// Calls back with parsed plugin data, or null if the plugin is unavailable or
// does not answer within PLUGIN_WAIT_MS.
function getPluginData(callback) {
  if (!pluginSupported()) {
    setPluginStatus('unsupported');
    callback(null);
    return;
  }
  if (plugin.latest && (Date.now() - plugin.latestAt) < PLUGIN_MAX_AGE_MS) {
    callback(plugin.latest);
    return;
  }
  if (plugin.lastErrorAt && (Date.now() - plugin.lastErrorAt) < PLUGIN_RETRY_AFTER_ERROR_MS && !plugin.subscribed) {
    callback(null); // failed very recently - don't make the user wait again
    return;
  }

  var done = false;
  var timer = setTimeout(function () {
    if (done) return;
    done = true;
    console.log('OpenMeteo plugin did not answer in time; falling back');
    callback(null);
  }, PLUGIN_WAIT_MS);
  plugin.waiters.push(function (result) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    callback(result);
  });
  ensurePluginSubscription();
}

function hourAt(timeSec, offsetMin) {
  if (typeof offsetMin === 'number') {
    var s = timeSec + offsetMin * 60;
    return Math.floor((((s % 86400) + 86400) % 86400) / 3600);
  }
  return new Date(timeSec * 1000).getHours();
}

// Rows in the watch's format: hour,wind10,gusts,windHigh,dir|...  (24 rows from now)
function buildRowsFromPlugin(p, unit) {
  var step = p.w10.step;
  var idx = Math.floor((Date.now() / 1000 - p.w10.start) / step);
  if (idx < 0) idx = 0;
  var n = Math.min(p.w10.values.length, p.dir.values.length, p.gust.values.length, p.w120.values.length);
  var end = Math.min(idx + 24, n);

  var rows = [];
  for (var j = idx; j < end; j++) {
    var a = p.w10.values[j], g = p.gust.values[j], h = p.w120.values[j], d = p.dir.values[j];
    if (typeof a !== 'number' || typeof g !== 'number' || typeof h !== 'number' || typeof d !== 'number') continue;
    rows.push(hourAt(p.w10.start + j * step, p.offsetMin) + ',' +
              Math.round(convertFromMs(a, unit)) + ',' +
              Math.round(convertFromMs(g, unit)) + ',' +
              Math.round(convertFromMs(h, unit)) + ',' +
              Math.round(d));
  }
  if (!rows.length) throw new Error('NO_ROWS');
  return rows.join('|');
}

function sendFromPlugin(p) {
  var unit = effectiveUnit(getWindUnitSetting(), p.unitText);
  var payload = buildRowsFromPlugin(p, unit);
  // The plugin gives wind at 120 m, same as the Global direct model.
  sendForecast(payload, p.name || 'Unknown location', unit, 0);
}

// ---------------------------------------------------------------- direct source (Open-Meteo)

// highAltKey is whichever Open-Meteo field is being used as the "high
// altitude" wind reading - wind_speed_100m for Benelux/KNMI, or
// wind_speed_120m for the Global/best_match model (100m itself isn't a
// standard variable outside KNMI's own Netherlands-specific model).
function buildRowsPayload(json, highAltKey, unit) {
  var times = json.hourly.time;             // e.g. "2026-07-22T17:00"
  var wind10 = json.hourly.wind_speed_10m;
  var windHigh = json.hourly[highAltKey];
  var gusts = json.hourly.wind_gusts_10m;
  var dir10 = json.hourly.wind_direction_10m;

  if (!wind10 || !windHigh || !gusts || !dir10) {
    throw new Error('MISSING_FIELDS');
  }

  var now = new Date();
  var nowIso = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' +
               pad(now.getDate()) + 'T' + pad(now.getHours()) + ':00';

  var startIdx = times.indexOf(nowIso);
  if (startIdx === -1) {
    startIdx = 0;
    for (var i = 0; i < times.length; i++) {
      if (new Date(times[i]) >= now) { startIdx = i; break; }
    }
  }

  var endIdx = Math.min(startIdx + 24, times.length);
  var rows = [];
  for (var j = startIdx; j < endIdx; j++) {
    var hour = parseInt(times[j].substring(11, 13), 10);
    rows.push(hour + ',' + Math.round(convertFromKmh(wind10[j], unit)) + ',' +
              Math.round(convertFromKmh(gusts[j], unit)) + ',' +
              Math.round(convertFromKmh(windHigh[j], unit)) + ',' +
              Math.round(dir10[j]));
  }
  return rows.join('|');
}

// Strips administrative-boundary prefixes that sometimes come attached to
// the raw boundary name (e.g. "Gemeente Tilburg", "Arrondissement Antwerpen")
// so only the actual place name is shown. Defensive fallback in case
// 'locality' is ever empty and we fall back to 'city'.
var ADMIN_PREFIX_RE = /^(gemeente|stad|stadsdeel|arrondissement|provincie|province of|municipality of|city of|county of|district of|borough of|commune de|ville de)\s+/i;

function cleanLocationName(name) {
  if (!name) return name;
  return name.replace(ADMIN_PREFIX_RE, '').trim();
}

// 'locality' is consistently the clean settlement name; 'city' is prone to
// echoing a raw administrative boundary label, so it is only a fallback.
function extractLocationName(data) {
  var name = data.locality || data.city || data.principalSubdivision || null;
  return name ? cleanLocationName(name) : 'Unknown location';
}

function fetchLocationName(lat, lon, callback) {
  var url = 'https://api.bigdatacloud.net/data/reverse-geocode-client' +
            '?latitude=' + lat + '&longitude=' + lon + '&localityLanguage=en';
  var xhr = new XMLHttpRequest();
  xhr.onload = function () {
    if (xhr.status === 200) {
      try {
        callback(extractLocationName(JSON.parse(xhr.responseText)));
      } catch (e) {
        callback('Unknown location');
      }
    } else {
      callback('Unknown location');
    }
  };
  xhr.onerror = function () { callback('Unknown location'); };
  xhr.timeout = 10000;
  xhr.ontimeout = function () { callback('Unknown location'); };
  xhr.open('GET', url);
  xhr.send();
}

function fetchForecast(lat, lon, model, unit, callback) {
  var modelParam, highAltKey;
  if (model === 'benelux') {
    modelParam = 'knmi_seamless';
    highAltKey = 'wind_speed_100m';
  } else {
    modelParam = 'best_match';
    highAltKey = 'wind_speed_120m';
  }

  var url = 'https://api.open-meteo.com/v1/forecast' +
            '?latitude=' + lat + '&longitude=' + lon +
            '&hourly=wind_speed_10m,' + highAltKey + ',wind_gusts_10m,wind_direction_10m' +
            '&models=' + modelParam +
            '&wind_speed_unit=kmh' +
            '&timezone=auto' +
            '&forecast_days=2';

  var xhr = new XMLHttpRequest();
  xhr.onload = function () {
    if (xhr.status === 200) {
      try {
        var json = JSON.parse(xhr.responseText);
        callback(null, buildRowsPayload(json, highAltKey, unit));
      } catch (e) {
        callback('PARSE_ERR');
      }
    } else {
      callback('HTTP_' + xhr.status);
    }
  };
  xhr.onerror = function () { callback('NET_ERR'); };
  xhr.timeout = 15000;
  xhr.ontimeout = function () { callback('TIMEOUT'); };
  xhr.open('GET', url);
  xhr.send();
}

function runDirectFetchAndSend(lat, lon, model) {
  var modelCode = (model === 'benelux') ? 1 : 0;
  var unit = effectiveUnit(getWindUnitSetting(), null);

  var locationName = null;
  var forecastPayload = null;
  var forecastErr = null;
  var settled = false;
  var pending = 2;

  // Watchdog: if location-name lookup and forecast fetch haven't BOTH
  // settled within this window, send whatever we have rather than leaving
  // the watch waiting forever.
  var watchdog = setTimeout(function () {
    if (settled) return;
    settled = true;
    if (forecastPayload) {
      sendForecast(forecastPayload, locationName, unit, modelCode);
    } else {
      sendError(forecastErr || 'TIMEOUT');
    }
  }, FETCH_TIMEOUT_MS);

  function maybeSend() {
    pending--;
    if (pending > 0 || settled) return;
    settled = true;
    clearTimeout(watchdog);
    if (forecastErr) {
      sendError(forecastErr);
      return;
    }
    sendForecast(forecastPayload, locationName, unit, modelCode);
  }

  fetchLocationName(lat, lon, function (name) {
    locationName = name;
    maybeSend();
  });

  fetchForecast(lat, lon, model, unit, function (err, payload) {
    if (err) { forecastErr = err; } else { forecastPayload = payload; }
    maybeSend();
  });
}

// The emulator's GPS is broken (pypkjs: "name 'Position' is not defined"), so
// there the forecast uses a fixed test spot. Only when running in the
// emulator (Pebble.platform === 'pypkjs'); real phones always use real GPS.
var EMULATOR_TEST_LAT = '51.5600';  // Tilburg
var EMULATOR_TEST_LON = '5.0900';

function fetchDirect(model) {
  if (Pebble.platform === 'pypkjs') {
    console.log('Emulator: GPS unavailable, using test location Tilburg');
    runDirectFetchAndSend(EMULATOR_TEST_LAT, EMULATOR_TEST_LON, model);
    return;
  }

  var gpsSettled = false;

  // Watchdog: navigator.geolocation's own "timeout" option is a request to
  // the OS, not a guarantee - on some phones (notably iOS under background
  // restrictions) neither callback ever fires. This guarantees the watch
  // always gets *something* back.
  var gpsWatchdog = setTimeout(function () {
    if (gpsSettled) return;
    gpsSettled = true;
    sendError('GPS_TIMEOUT');
  }, GPS_TIMEOUT_MS);

  navigator.geolocation.getCurrentPosition(
    function (pos) {
      if (gpsSettled) return;
      gpsSettled = true;
      clearTimeout(gpsWatchdog);
      runDirectFetchAndSend(pos.coords.latitude.toFixed(4), pos.coords.longitude.toFixed(4), model);
    },
    function () {
      if (gpsSettled) return;
      gpsSettled = true;
      clearTimeout(gpsWatchdog);
      sendError('GPS_ERR');
    },
    { timeout: 15000, maximumAge: 60000, enableHighAccuracy: false }
  );
}

// ---------------------------------------------------------------- request entry point

function handleRequest() {
  var model = getWindModelSetting();
  console.log('REQUEST: source=' + model + ' unit=' + getWindUnitSetting() + ' plugin=' + getPluginStatus());
  if (model !== 'auto') {
    fetchDirect(model);          // 'global' or 'benelux': never uses the plugin
    return;
  }
  getPluginData(function (p) {
    if (p) {
      try {
        sendFromPlugin(p);
        return;
      } catch (e) {
        console.log('Plugin data unusable (' + e + '); falling back');
      }
    }
    fetchDirect('global');
  });
}

// ---------------------------------------------------------------- settings page (Clay)

function clayOptions() {
  return { autoHandleEvents: false, storageImpl: clayStorage };
}

function currentUnitForPage() {
  var setting = getWindUnitSetting();
  return setting === 'auto' ? effectiveUnit('auto', null) : setting;
}

function buildClay() {
  var unit = currentUnitForPage();
  var model = getWindModelSetting();

  // Pre-fill the page with the saved values (Clay reads them from storage).
  clayStorage.setItem('clay-settings', JSON.stringify({
    DataSource: model,
    WindUnit: getWindUnitSetting(),
    WarnGust: String(getWarnIndexSetting('warn_gust_index')),
    WarnHigh: String(getWarnIndexSetting('warn_high_index')),
    Theme: getThemeSetting()
  }));

  var config = buildClayConfig({
    unitLabel: unitLabel(unit),
    warnOptions: warnOptionsForUnit(unit),
    model: model,
    pluginStatus: getPluginStatus(),
    pluginUrl: PLUGIN_URL
  });
  return new Clay(config, null, clayOptions());
}

var activeClay = null;

Pebble.addEventListener('showConfiguration', function () {
  activeClay = buildClay();
  Pebble.openURL(activeClay.generateUrl());
});

function settingValue(raw, key) {
  var x = raw[key];
  return (x && typeof x === 'object' && 'value' in x) ? x.value : x;
}

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) return;
  try {
    var clay = activeClay || buildClay();
    var raw = clay.getSettings(e.response, false);

    console.log('Settings saved: ' + JSON.stringify(raw));
    var before = [getWindModelSetting(), getWindUnitSetting(), getWarnIndexSetting('warn_gust_index'), getWarnIndexSetting('warn_high_index')].join('|');
    var model = settingValue(raw, 'DataSource');
    if (model === 'auto' || model === 'global' || model === 'benelux') lsSet('wind_model', model);

    var unit = settingValue(raw, 'WindUnit');
    if (unit === 'auto' || unit === 'kmh' || unit === 'mph' || unit === 'ms' || unit === 'kts') lsSet('wind_unit', unit);

    var gustIdx = parseInt(settingValue(raw, 'WarnGust'), 10);
    if (gustIdx >= -1 && gustIdx <= 4) lsSet('warn_gust_index', String(gustIdx));

    var highIdx = parseInt(settingValue(raw, 'WarnHigh'), 10);
    if (highIdx >= -1 && highIdx <= 4) lsSet('warn_high_index', String(highIdx));

    var theme = settingValue(raw, 'Theme');
    if (theme === 'light' || theme === 'dark') lsSet('theme', theme);

    // Theme changes apply on the watch immediately, without a refetch.
    Pebble.sendAppMessage(
      { 'DARK_MODE': getThemeSetting() === 'dark' ? 1 : 0 },
      function () {},
      function (err) { console.log('Theme send failed: ' + JSON.stringify(err)); }
    );

    // Source, unit or warning changes: fetch and send fresh data right away,
    // so the watch updates without pressing Select. (Theme alone was already
    // sent above and needs no refetch.)
    var after = [getWindModelSetting(), getWindUnitSetting(), getWarnIndexSetting('warn_gust_index'), getWarnIndexSetting('warn_high_index')].join('|');
    if (after !== before) {
      handleRequest();
    }
  } catch (err) {
    console.log('Config parse error: ' + err);
  }
});

// ---------------------------------------------------------------- lifecycle

Pebble.addEventListener('ready', function () {
  console.log('WindSock JS ready');
  // Check the plugin in the background on every start, whichever data source
  // is selected, so the status line on the settings page is always current
  // (e.g. right after the plugin was installed or updated). With the plugin
  // source selected it also has the data ready before the watch asks.
  ensurePluginSubscription();
});

Pebble.addEventListener('appmessage', function (e) {
  if (e.payload && e.payload.REQUEST) {
    handleRequest();
  }
});