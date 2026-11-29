# Pebble WindSock
Basic Windsock app for Pebble watch.
I mainly built this for a quick wind check whilst drone flying, but I can imagine it being useful for many other an outdoor activity :-)

- Current release: 2.0.0
- See releases for changelog
- Also released app to Pebble Store. PBW available in releases here

## Features
- Main screen with location, wind direction arrow (!) and windspeeds for 10m, gusts and 120m (100m with the KNMI model)
- Forecast screen with a 24h forecast list (incl direction!). On Emery you can scroll it by touch
- 12 hour forecast graph on the third screen: 10m wind (solid), gusts (dashed) and high altitude wind (dotted)
- Long location names scroll once so you can read them in full. Select (or a tap on Emery) scrolls them again
- Strong wind warnings: pick a threshold for gusts and for the high altitude wind, and they turn red on the main and forecast screens (and in the graph)
- Dark Mode, which flips the background and normal text. The red warnings stay red
- Windspeed unit: km/h (default), mph, m/s or knots. Or choose "Same as Pebble app" to follow the unit you set in the Pebble app (needs the OpenMeteo plugin)
- Works on all Pebble platforms except Gabbro, with a responsive layout for Flint and Emery
- Phone-side settings screen, see below

<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/main.png"></img>&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/main_mph.png"></img>&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/forecast.png"></img>&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/graph.png"></img>

## Buttons
- Up: 12 hour graph
- Down: 24h forecast list
- Select: refresh now
- Back: return to the main screen (from the graph and the forecast)

## Where the wind data comes from
Wind data comes from https://open-meteo.com, which is free and needs no API key. WindSock can get it in three ways. You choose in the settings under **Data source**:

- **OpenMeteo plugin (recommended, default)**: uses my OpenMeteo plugin for the Pebble app ([store](https://apps.repebble.com/openmeteo_13d06d4a933e4bbab47c8756), [source](https://github.com/Moaske/PebblePLG-OpenMeteo)). It uses the weather locations and the units you set in the Pebble app. You need plugin version 1.2.0 or newer, because that is the first version with hourly 10m wind. If the plugin is missing, too old or not answering, WindSock quietly falls back to a direct Open-Meteo request, so the app always works. The settings page shows whether the plugin was detected and has a button to get or update it
- **Open-Meteo direct: Global**: WindSock asks Open-Meteo itself for the location of your phone (GPS) and reads the best matching model for that location. High wind is at 120m
- **Benelux (KNMI)**: also direct, but with the KNMI model, which is a more accurate model for the Netherlands and its surroundings. It actually reports the high wind at 100m, and the labels on the watch change accordingly. It only has data for that area

With the direct options the location name is looked up with a BigDataCloud call. With the plugin the name comes from the plugin's location. Fresh data is loaded at every app start, the Select button refreshes manually, and saving settings that change the data (source, unit, warnings) refreshes automatically.

## Phone settings

<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/phone_settings.png" width="320">&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleWindsock/blob/main/docs/phone_settings2.png" width="320">

The settings page is built with [Clay](https://github.com/pebble/clay) and has these sections:

- **Wind data**: the plugin status (detected, too old, not found) with a get or update button, and the Data source picker
- **Wind speed unit**: km/h, mph, m/s, knots or same as the Pebble app
- **Strong wind warnings**: threshold for gusts and for the high altitude wind, in the unit you chose (or None). After changing the unit, save and reopen the page to see the thresholds in that unit
- **Appearance**: Light or Dark background

Theme changes show up on the watch immediately. Other changes refresh the data right away if the watch app is open.

## Building it yourself
WindSock is a CloudPebble project. If you build it yourself:

- Message keys: `REQUEST`, `FORECAST_DATA`, `ERROR`, `LOCATION_NAME`, `WIND_UNIT`, `MODEL_TYPE`, `WARN_GUST_THRESHOLD`, `WARN_HIGH_THRESHOLD`, `DARK_MODE`
- Dependency: `@rebble/clay`
- Files: `src/c/main.c` (the watch app), `src/pkjs/index.js` (phone side) and `src/pkjs/config.js` (settings page)
- Image resources: the action bar icons `GRAPH`, `LIST_FORECAST` and `REFRESH`, plus white versions for dark mode: `GRAPH_WHITE`, `LIST_FORECAST_WHITE` and `REFRESH_WHITE`
- Capabilities: location and configurable

## Emulator
The emulator has no working GPS and no plugin support, so there WindSock uses a fixed test location (Tilburg) and direct Open-Meteo data. On a real phone it always uses real GPS or the plugin.

Coded completely with Claude and PebbleCloud.
