# Changelog

All notable changes to Equinox will be documented in this file.

## Unreleased

- Main card: `show_mode_labels: true` (**Show mode names** in the **Elements** tab) shows the name of each mode under its icon in the `classic`, `compact` and `thin` layouts. It is off by default.
- Fixed sensor history dialogs opening partly off-screen on iOS when the card sits in a second or later dashboard column.

## 0.5.6

- SmartPI calibration (SmartPI 1.2.0): while a calibration waits for its next pulse, the Health tab shows what it waits for (quiet night, steady setpoint, hours without a setpoint change or an expected heating cut, for example). It is hidden with a SmartPI version that does not publish it.

## 0.5.5

- History charts: a value that is no longer published ends at that time instead of being drawn until the next value. For example the SmartPI learning chart showed the cause of a suspension (such as `waiting for water sample`) for the rest of the day after the learning had resumed. A period without a value is a gap in the curve and shows no value in the tooltip (ha-better-history 0.8.0).

## 0.5.4

- SmartPI calibration (SmartPI 1.1.1): the Health tab shows the result `response confirmed` (the dead time and the emitter lag confirmed by two pulses), whether the response model is confirmed, the responses read and the heating-rate readings, and the automatic status `waiting for a quiet night (response not confirmed)`; the earlier result and status words stay shown. The calibration notes describe a calibration that measures the response model first and starts by itself while that model is not confirmed.
- Main card: the calibration icon is `mdi:tune-vertical` in the info tone, shown during any calibration in progress, automatic or requested, between its pulses too.

## 0.5.3

- SmartPI overview: an **In short** group at the top shows the learning step and its progress, what SmartPI does now and what the learning waits for, with a short explanation, from the plain summary that SmartPI publishes (`live.summary`). It is hidden with a SmartPI version that does not publish it (before SmartPI 1.1.0).
- SmartPI learning: Overview and Learning show the learning as suspended, with its cause, whenever SmartPI blocks it: disturbance entity, heating unavailable entity, water temperature missing, waiting for the first water sample or pause. The pause and resume buttons of Actions are removed, as the SmartPI `set_smartpi_learning` service they called is deprecated: turn the disturbance entity on to suspend the learning.

## 0.5.2

- SmartPI: the room model tab is hidden when the thermostat does not publish a room model (SmartPI 1.0.2 makes the room model an experimental option, off by default).
- SmartPI learning: the two new reasons of the loss coefficient learning (window low late in a passive period, passive period not observed) are shown in French and English.

## 0.5.1

- Regulation dashboards: numbers follow the card language (decimal separator, grouping from five digits) and durations use short units. SmartPI shows A in °C/h and B in h⁻¹ (model, room model and calibration), and the thermal time constant τ in hours next to them while it is reliable; the A and B graphs are per hour too (ha-better-history 0.7.0). Dashboards accept `significant_digits` on values and metrics.
- Regulation dashboards layout: blocks keep their own height instead of stretching to the tallest neighbour, notes take a full row and can fold a longer explanation under "Learn more" (`details_key`), and metric grids keep readable tiles (`columns` as a maximum, optional `min_width`), dropping columns on narrow screens. The SmartPI model, calibration, anticipation, forecasts, learning and hot-water groups are laid out more compactly.
- SmartPI notes: a short text, with the full explanation under "Learn more".

## 0.5.0

- Equinox for SmartPI 1.0: the SmartPI dashboard follows SmartPI 1.0.0, which it requires. With SmartPI 0.6, stay on Equinox 0.4.9.
- SmartPI 1.0 model: the room model is observation only, and the dashboard no longer shows what SmartPI 1.0 removed (feed-forward correction FF3, slow feed-forward trim, time-to-setpoint, heating balance, emitter lag learning tab). The room model tab shows the quiet periods and the recorded history used; Model and prediction shows the response model (dead time after a start, response time constant, effective dead time, prediction error, confidence); Command shows the gain delay and the closed-loop time next to Kp, Ki and Ti.
- Target approach shows the slope anticipation (correction in degrees, horizon in use and its source, anticipated temperature); Overview and Target approach plot the thermostat setpoint.
- Protections shows the calibration by pulses (state, pulses, result, reading against the values in use, corrections) and the heating rate decision of the last calibration, in French and English. Learning shows why the learning is blocked.
- Hot-water heating with a heating curve: Command shows the mode, the emitter type, the supply water temperature, the emitter output and whether the water is too cold to learn; Learning explains the matching reasons.
- The dead band group of Model and prediction shows the integral speed in the dead band (in % of its normal speed, 0 when frozen).
- New SmartPI history graphs drawn from the recorded diagnostics: "Why the command moves", "Outdoor temperature and holding power" and "Hot water" (Command), the recorded setpoint and the control phase ribbon (Target approach), "Response model" (Model and prediction), heating rate and loss coefficient with stage, block reason and calibration ribbons (Learning).
- SmartPI wording: two names only, dead time and emitter lag, in French and English.
- History graphs: tooltips sit beside the cursor, are compact on touch screens and show units; the header keeps its room when the graphs are fitted to the card (ha-better-history 0.6.3). Room model charts load 24 hours by default with a time-range selector.
- Fix "Smart PI calibration active" shown on every SmartPI 1.0 thermostat.

## 0.5.0-rc.4

- SmartPI 1.0.0-rc.5: the dead band group of Model and prediction shows the integral speed in the dead band (in % of its normal speed, 0 when frozen). The proportional modes of the removed option "Allow damped P near deadband edge" are no longer listed.
- SmartPI history graphs follow the richer recorded diagnostics. Command: "Why the command moves" (calculated and applied command, feed-forward, proportional and integral terms, integral mode and governance regime ribbons), "Outdoor temperature and holding power" and, with hot-water heating, a "Hot water" graph (water temperature, emitter output factor, command). Target approach: the recorded setpoint and the control phase ribbon. Model and prediction: a "Response model" graph (dead time, rest of the emitter lag, effective dead time, anticipation horizon). Learning: A and B with the stage, block reason, latest reason and calibration state ribbons. Ribbons show the values as SmartPI publishes them.

## 0.5.0-rc.3

- SmartPI hot-water heating with a heating curve: Command shows, when the option is on, the mode (with or without water sensor), the emitter type, the supply water temperature, the emitter output in % and whether the water is too cold to learn the heating rate. Learning explains the new reasons (water too cold, emitter output limited, water temperature missing), in French and English.

## 0.5.0-rc.2

- SmartPI 1.0.0-rc.2: Protections shows the heating rate decision of the last calibration (kept close to the reading, corrected without a learned value, moving because the learning confirms it, kept because the learning does not confirm it), in French and English, and the calibration note explains that the heating rate is corrected only when the learning's own measures confirm the reading.
- History graphs: tooltips sit beside the cursor instead of covering the inspected point, are compact on touch screens and show units; the header keeps its room when the graphs are fitted to the card (ha-better-history 0.6.3).

## 0.5.0-rc.1

- Follow SmartPI 1.0: the room model is observation only. Command no longer shows the wall part of the holding power (value and curve), and the holding source is always the learned model. The room model tab shows whether the regulation uses it (no, observation only) and its notes no longer say it supplies the holding power.
- SmartPI 1.0 stage 6: the emitter lag tab is gone (SmartPI no longer publishes `tar_learning`). The room model tab shows the quiet periods (count, why none can be found, start, end and regulated start of the last one), the hours of recorded history and why the recorded data are currently excluded. Model and prediction shows the response-model events awaiting confirmation (hidden at 0).
- SmartPI 1.0 stage 5: Model and prediction shows one dead time after a start that follows the mode (its reliability and the last wait outcome too) instead of a heating and a cooling dead time; the dead time after a stop is gone, as is its note. The anticipation horizon source `dead time` reads Dead time after a start.
- SmartPI 1.0 stage 4: Command shows the gain delay, where it comes from (dead time after a start) and the closed-loop time (λ) next to Kp, Ki and Ti. The emitter lag tab no longer shows the applied values SmartPI stopped publishing (dead time in force and used by the gains, its source, the gain reference, the limit on the learned emitter lag and its reason) nor their 7-day graph.
- SmartPI 1.0 stage 3: the Heating balance group is gone (SmartPI no longer publishes it). The anticipation horizon source reads Response model, Target approach and Protections explain the anticipation horizon and the calibration corrections accordingly (only the heating rate is corrected; the horizon in use is the response model one), and Protections shows where the near band comes from, including No response model.
- Fix "Smart PI calibration active" shown on every SmartPI 1.0 thermostat: the calibration state is compared without case, and only the `Calibration` phase or a state other than `idle` counts as a running calibration.
- SmartPI 1.0: Protections shows the calibration by pulses (state, pulses, result, last request, reading against the values in use, corrections) and the regulation mode with the heating cut above the setpoint; the automatic calibration rows are gone. Model and prediction shows the response model (dead time, response time constant, effective dead time and its 7-day history, prediction error, source, confidence) next to the dead times; the emitter lag on constant-power phases is gone from Learning. Learning shows why the learning is blocked. The direct-start labels (measurement pulses) and the new integral hold sources are translated in French and English.
- SmartPI 1.0: the dashboard no longer shows what SmartPI 1.0 removed: the feed-forward correction FF3 and its thermal twin, the slow feed-forward trim (FFTrim) and its Equilibrium / FFTrim section, and the time-to-setpoint estimate. Overview and Model and prediction lose the matching statuses; the Room model and Emitter lag tabs are unchanged.
- SmartPI: the dashboard uses two names only, dead time (the time before the room temperature first moves after a command) and emitter lag (the mean time the commanded heat takes to arrive in the room), in French and English. The initial dead time measurement says dead time; the response and morning/refined learning values say emitter lag.
- SmartPI: follow the slope anticipation that replaces the setpoint trajectory, in heating and cooling. Target approach shows the anticipation correction in °C, the horizon in use and where it comes from (heating balance, dead times or none) and the anticipated temperature, in French and English; its temperature graph plots the measured temperature, the anticipated temperature and the thermostat setpoint. Overview plots the thermostat setpoint. The trajectory, filtered setpoint and braking indicators, their history series and the matching FF3 and FFTrim states are gone from the dashboard.
- Emitter lag: the text for a morning not confirmed reads "less than 1.5 hours" at the low setpoint.
- Room model: translate the current refusal reasons (quiet periods, heat balance checks) in French and English.
- Emitter lag: show the lower bound from comfort steps cut by sunrise, the confirmation of the last evaluation and local dates (`YYYY-MM-DD`).
- Load 24 hours by default in the Room model charts, with a time-range selector for longer periods on demand, to reduce initial history volume, especially for SmartPI debug recordings.
- Add SmartPI 0.7 Room model and Emitter lag tabs with French and English states, model comparison, forecasts, forecast accuracy against unchanged temperature, and learned emitter lag diagnostics.
- Show the feedforward holding source and wall contribution in Command, with a source timeline and wall power overlaid on FF/PI history.
- Cover the SmartPI Recorder series, adding room coefficient/forecast-error. Keep live-only forecasts, reference scores and evaluation details out of historical curves.
- Add safe live coefficient ratios in % of full power per °C and physical unit metadata for the new recorded attributes. Document remaining historical series requests.

## 0.4.9

- Add a built-in TPI regulation dashboard for Versatile Thermostat: power, coefficients and thresholds in use, temperature and power history, Auto TPI learning progress, last cycle result and a graph of the learning session from its start (room temperature, setpoint, learned coefficients), and actions to resume, restart or stop the learning. The Auto TPI part requires a Versatile Thermostat version that publishes its learning sensor as `specific_states.regulation_diagnostics`.
- Regulation dashboards: a `history` graph can start at a date read from a value (`start`, capped by `max_range`), and a series can name a `fallback` series used when its entity is not configured.

## 0.4.8

- Update ha-better-history to 0.5.1 and Vite to 8.3.8: selected history targets show as compact chips again with Home Assistant 2026.9 and later, and closing a history picker inside a Home Assistant dialog no longer closes that dialog.
- Fix the Liquid Glow border glow disappearing with themes that set `ha-card-border-width` to a bare `0` (no unit) since 0.4.5. The card now normalizes the theme border width before using it in the glow position.

## 0.4.7

- Add a Schedule menu entry when the ha-chauffage integration is set up. It opens the ha-chauffage schedule card for the card's thermostat in a dialog, with its weeks, slots, overrides and access levels. A new `show_schedule` option hides it.

## 0.4.6

- SmartPI: the integral guard is gone, so its source and the guard integral modes are no longer shown.
- Label every SmartPI FFTrim rejection and transfer reason in French and English, including generated codes (frozen trim, regime, integral mode, constraint, pending confirmation), through a new `prefix_map` on `status` blocks. Unknown codes still show their raw value.

## 0.4.5

- Add per-element visibility options for temperature, humidity, setpoint, HVAC and preset selectors, auto-start/stop, power information, HVAC action, events and menu across classic, compact and thin layouts. Empty rows collapse automatically; all new options default to visible.
- Group card visibility controls in a new Elements tab in the visual editor, with English and German labels and documented YAML options.
- Honor the Home Assistant `--ha-card-border-width` theme variable on the card border and Liquid Glow edges, allowing parent layouts and themes to remove or resize borders.
- Add a 12-hour integral history in the SmartPI Command section, displaying the recorded integral state in °C·min.
- Add a 12-hour Kp/Ki history with separate Y axes and physical units for each gain.
- Add unit metadata for the three new SmartPI Recorder attributes in the general history viewer.
- Clarify gradual integral release during stalled recoveries and excess integral reduction during thermal protection cuts, matching SmartPI 0.6.2 behavior.
- The new history charts require SmartPI 0.6.2 or later and recorded diagnostics. Older periods without these attributes remain unavailable.

## 0.4.4

- Show SmartPI heating-phase counts and the response-delay resolution target, and explain phases interrupted by a restart.
- Keep A and B dispersion indicators side by side in Model and prediction, with wrapping on narrow screens.
- Show SmartPI response delay estimates, dead time detection waits and outcomes, and translated integral unwind modes while preserving the eight historical series.
- Clarify initial learning with explained response/loss measurements, collection bars using the thermostat's targets, and nearby response-delay information. Remove the overall completion percentage, explain unavailable delays and paused collection, and translate thermal protection cuts in Overview and Protections.

## 0.4.3

- update ha-better-history to 0.5.0

## 0.4.2

- Prevent date-picker close and focus events from dismissing the History dialog; protect the dialog backdrop while a history picker is open.
- fix card borders not using theme css.
- Updated the  SmartPI dashboard with current schema v2 diagnostics.
  . Show the current trajectory phase in Overview, group Kp/Ki with the published effective integral time Ti, and clarify the next automatic calibration retry.
  . Keep FF3/twin diagnostics in Model and prediction and separate temperature/setpoint and  calculated/applied command histories in Target approach.

## 0.4.1

- Keep the frost-protection preset visible when a Versatile Thermostat is turned off.
- Allow thin cards to display their configured or entity name as a compact title.


## 0.4.0

- Migrate the built-in SmartPI dashboard and calibration indicator to diagnostic schema v2, using `live` for current values and `history` for Recorder graphs.
- Distinguish live FFTrim state from retained results and applied transactions, and expose the integral hold source in the SmartPI dashboard.
- Add regulation value formatter to dashboard engine
- Reworked SmartPI Regulation dialog covering the summary, command, FFTrim, anticipation, learning, thermal model, and supervision/actions.
- Show the SmartPI thermal-learning enabled/paused state in Regulation Summary and add confirmed pause/resume actions.
- Split SmartPI supervision from maintenance actions and bind the learning control to the published diagnostics state so its pause/resume label follows the current setting.

## 0.3.2

- Add capability-gated Versatile Thermostat auto-start/stop stop-mode controls, `hvac_mode_reason` status messages, and auto-fan plugin support while preserving legacy auto-fan and standard climate fan modes.
- updated ha-better-history to 0.4.1
- updated load-ha-components to 2.1.0

## 0.3.1

- Fix the full TypeScript check for sensor-history restoration, readonly Regulation paths, and statically loaded translations.
- bump ha-better-history to 0.3.1
- bump load-ha-compnenents to 2.0.0
- updated equinox to new load-ha-compnents api

## 0.3.0

- Replaced static valve and power-request icons with borderless radial percentage gauges, added an option to hide the adjacent value while matching the gauge's outer diameter to other status icons, simplified gauge hover text, and kept instant power in the detailed dialog.
- Fixed dialogs becoming unreadable with Home Assistant themes that use transparent card backgrounds.
- Added generic per-mode label, icon, tone, and visibility customization for HVAC, preset, fan, and vertical/horizontal swing modes.
- Added Home Assistant's icon picker to per-mode customization in the visual editor.
- Emphasized default localized mode names in the visual editor while keeping exact Home Assistant values secondary.
- Fixed VT auto-fan display priority and neutral fallbacks for unknown climate modes.


## 0.2.4

- Update ha-better-history component
  . fix invalid graph color handling
  . fix stacked graph x-axis alignment
  . fix timeline ribbon graph grouping

## 0.2.3

- Add Presentation options to hide fan and swing selectors, and replace the popup setpoint toggle with a slider/buttons selector.
- Replace `ha-md-list` usage in Equinox popups with native list buttons so the card no longer tries to load unsupported Home Assistant list components.

## 0.2.2

- fix card background color picker values from HA theme color IDs and fractional RGB channels
- fix the custom sensor more-info date picker being clipped below the dialog, making its validation button unreachable
- fix history dialog close behavior inside popup containers such as browser_mod so closing with the dialog X no longer navigates to the previous dashboard
- update ha-better-history component
  . fix live refresh for some attributes
  . fix tooltoip position overflowing top of window in some case

## 0.2.1

- Highlight active SmartPI calibration in the Regulation overview and on the card status icons.
- Add Home Assistant 2026.6 card picker suggestions for climate entities
- Fix thin fan icon color for normal mode

## 0.2.0

- Add new "Thin" layout, a compact control layout with color-coded popup temperature sliders, responsive sensor readings, inline HVAC/preset/fan/swing popups, and horizontal state icons.
- Fix the thin card ventilation icon color for generic fan modes such as `normal`.
- Add new setpoint setter ( legacy +/- setpoint setter can be switched back from the config )
- Many UI improvements
- Add custom more-info dialog box.
- Show the configured humidity entity in the default history only when the climate does not already expose
- Replace the temporary boost circular duration selector with a horizontal slider matching the popup setpoint control.

## 0.1.11

- improve vtherm-hysteresis regulation dashboard layout and diagnostics
- center orphan regulation grid items
- updated ha-better-history to 0.2.6

## 0.1.10

- Align icons and colors with Home Assistant conventions n( thanks @yosef-chai )
- set default theme to glow

## 0.1.9

- Auto-discover Regulation diagnostics from `specific_states.regulation_diagnostics`, removing the need to configure `diagnostic_entity`. ( needs smartPI >= 0.3.3 )
- Mount Equinox dialogs only while active so closed popovers, history, Regulation, lock, and message overlays release their listeners and state.
- Fix: Keep floating menus inside viewport

## 0.1.8

- Rewrote SmartPI regulation wording and layout
- Unify Regulation navigation with Equinox UX
- Added browser history to Regulation section.

## 0.1.7

- introduce Regulation dashboards.
  Dynamically generated dashboards from json files.
  Only available to SmartPI for now.

## 0.1.6

- ha-better-history 0.2.5
  . fix race condition when adding multiple attributes at the same time
  . fix legend padding when a segment is displayed under the graph
  . fix long press on chips clearing the popup on release.

- fix menu not working when card is embedded in a dialog window.
- add Hebrew language ( thx @yosef-chai )

## 0.1.5

- make HVAC and preset selector surfaces follow the configured card background
- make setpoint +/- buttons follow the configured card background
- ha-better-history 0.2.3:
  . fix chart clipping on loading multiple sources
  . add colored dots near scales
  . prevent scale ticks to appear above the chart.
  . allow to manually split/join scales for same unit graphs by dragging colored dots to the wated scale side.
  . auto scale splitting is more conservative
  . prevent splitting when there's 2 different units ( forced to one scale per unit )
  . prevent more than 2 different units per graph

## 0.1.4

- update ha-better-history to 0.2.2
- add card background color and opacity style options

## 0.1.3

- update ha-better-history to 0.2.1
  . set units and scale group to attributes and entities from the graph by right click/long press the attributes chips

## 0.1.2

- add card background color and opacity options in the visual editor

- update ha-better-history to 0.2.0
  . now we can set units and scale group to attributes from the graph by right click/long press the attributes chips
  . some UI fixes

## 0.1.1

- updated ha-better-history-component to 0.1.7
  . better UX on mobile
  . improved range selection slider handling on mobile & desktop.
- use private custom-element tag to avoid versionning conflict with other card using history component
- handle browser history
- fix card should default to automatic height
- improve Liquid Glow active heat/cool side glow with a center-out expanding pulse while preserving the Home Assistant card border theme
- Add option to only display border glow when hvac is active ( default checked )
- add editor tabs to hide specific HVAC mode and preset buttons based on the attached climate capabilities

## 0.1.0

### Initial release

- Lovelace card for Home Assistant climate entities (Versatile Thermostat + standard).
- **Climate controls**: HVAC mode selector, temperature setpoint and responsive color-coded `heat_cool` range controls.
- **Preset selector** with Versatile Thermostat and standard preset support.
- **Boost / timed preset dialog** with circular duration slider.
- **Swing mode dialog** for `swing_mode` and `swing_horizontal_mode`.
- **Fan mode selector** with auto/off/speed icons.
- **Lock UI**: PIN pad dialog for VT lock/unlock with code validation.
- **History dialog** powered by `ha-better-history`: multi-series charts, entity/attribute series, no-refetch view zoom, display modes (stair/line/column), export/import, draggable zoom window, live future range, and browser Back/Forward handling.
- **Two visual themes**: `flat` (default) and `liquid_glow` (animated border glow).
- **Two display modes**: `classic` and `compact` (responsive with optional icon-only popups).
- **Primary display**: `setpoint` (temperature emphasis) or `sensors` (sensor values emphasis).
- **Power and humidity info**: optional external sensors with popover details.
- **Responsive layout**: adapts to narrow cards, mobile-friendly.
- **i18n**: 19 languages with runtime translation loading.
- **Light mode fix**: detects HA theme dark mode instead of OS preference.
- **Attribute unit map**: semantic unit resolution for history charts (including `temperature` → °C/°F).
- **Precompressed `.js.gz` files** for gzip-aware Home Assistant deployments.
- **HACS support**: `hacs.json` manifest, GitHub Actions CI/CD, draft release workflow.
