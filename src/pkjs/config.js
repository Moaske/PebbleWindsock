// WindSock settings page (Clay). Exported as a function because a few
// labels depend on what the user has chosen / what the phone has detected:
//   opts.unitLabel     e.g. "km/h"  - suffix for the warning threshold options
//   opts.warnOptions   e.g. [30,35,40,45,50] - thresholds for the current unit
//   opts.model         'auto' | 'global' | 'benelux'
//   opts.pluginStatus  'ok' | 'outdated' | 'missing' | 'unsupported' | 'unknown'
//   opts.pluginUrl     where the "Get the plugin" button points

function pluginStatusHtml(status, url) {
  var box = 'border-radius:6px;padding:10px 12px;margin:0 0 4px;font-size:14px;line-height:1.4;';
  var button = 'display:inline-block;margin-top:8px;padding:8px 14px;border-radius:6px;' +
               'background:#ff4700;color:#fff;font-weight:bold;text-decoration:none;';
  if (status === 'ok') {
    return '<div style="' + box + 'background:#1f3d24;color:#9be7a8;">' +
           '&#9679; OpenMeteo plugin detected. WindSock uses it as its data source.</div>';
  }
  if (status === 'outdated') {
    return '<div style="' + box + 'background:#4a3a14;color:#ffd98a;">' +
           '&#9679; OpenMeteo plugin found, but it is too old for WindSock (hourly 10 m wind is missing). ' +
           'WindSock is using Open-Meteo directly until you update it.' +
           '<br><a style="' + button + '" href="' + url + '">Update the plugin</a></div>';
  }
  if (status === 'error') {
    return '<div style="' + box + 'background:#4a3a14;color:#ffd98a;">' +
           '&#9679; The OpenMeteo plugin reported a problem (check its permissions in the Pebble app). ' +
           'WindSock is using Open-Meteo directly.</div>';
  }
  if (status === 'unsupported') {
    return '<div style="' + box + 'background:#333;color:#ccc;">' +
           '&#9679; This Pebble app version (or the emulator) has no plugin support. ' +
           'WindSock is using Open-Meteo directly.</div>';
  }
  if (status === 'missing') {
    return '<div style="' + box + 'background:#4a3a14;color:#ffd98a;">' +
           '&#9679; OpenMeteo plugin not found. WindSock is using Open-Meteo directly, so everything still works. ' +
           'Install the plugin to use your Pebble app locations and units.' +
           '<br><a style="' + button + '" href="' + url + '">Get the OpenMeteo plugin</a></div>';
  }
  return '<div style="' + box + 'background:#333;color:#ccc;">' +
         '&#9679; Plugin status unknown yet. Open WindSock on your watch once, then come back here.' +
         '<br><a style="' + button + '" href="' + url + '">Get the OpenMeteo plugin</a></div>';
}

module.exports = function (opts) {
  var warnItems = [{ label: 'None', value: '-1' }];
  for (var i = 0; i < opts.warnOptions.length; i++) {
    warnItems.push({ label: opts.warnOptions[i] + ' ' + opts.unitLabel, value: String(i) });
  }

  var highLabel = opts.model === 'benelux' ? '100m wind' : '120m wind';

  return [
    {
      "type": "heading",
      "defaultValue": "WindSock Settings"
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Wind data" },
        { "type": "text", "defaultValue": pluginStatusHtml(opts.pluginStatus, opts.pluginUrl) },
        {
          "type": "select",
          "messageKey": "DataSource",
          "label": "Data source",
          "defaultValue": "auto",
          "description": "OpenMeteo plugin uses the plugin when it is installed and falls back to Open-Meteo directly when it is not. " +
                         "Benelux (KNMI) always connects directly. The 120m column shows 100m wind for KNMI.",
          "options": [
            { "label": "OpenMeteo plugin (recommended)", "value": "auto" },
            { "label": "Open-Meteo direct: Global", "value": "global" },
            { "label": "KNMI model only direct: Benelux (KNMI)", "value": "benelux" }
          ]
        }
      ]
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Wind speed unit" },
        {
          "type": "select",
          "messageKey": "WindUnit",
          "label": "Unit",
          "defaultValue": "kmh",
          "description": "\"Same as Pebble app\" follows the unit set in the Pebble app (needs the plugin; otherwise km/h).",
          "options": [
            { "label": "km/h", "value": "kmh" },
            { "label": "mph", "value": "mph" },
            { "label": "m/s", "value": "ms" },
            { "label": "Knots", "value": "kts" },
            { "label": "Same as Pebble app", "value": "auto" }
          ]
        }
      ]
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Strong wind warnings" },
        {
          "type": "text",
          "defaultValue": "Turn Gusts or the high-altitude wind red on the main and forecast screens once they pass a threshold. " +
                          "Thresholds follow the unit above; save and reopen after changing the unit to see its numbers."
        },
        {
          "type": "select",
          "messageKey": "WarnGust",
          "label": "Gusts",
          "defaultValue": "-1",
          "options": warnItems
        },
        {
          "type": "select",
          "messageKey": "WarnHigh",
          "label": highLabel,
          "defaultValue": "-1",
          "options": warnItems
        }
      ]
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Appearance" },
        {
          "type": "select",
          "messageKey": "Theme",
          "label": "Background",
          "defaultValue": "light",
          "description": "Dark flips the background and normal text. Warning reds stay as they are.",
          "options": [
            { "label": "Light", "value": "light" },
            { "label": "Dark", "value": "dark" }
          ]
        }
      ]
    },
    {
      "type": "submit",
      "defaultValue": "Save"
    }
  ];
};