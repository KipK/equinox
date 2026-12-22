import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Load the existing TypeScript modules and bundled JSON without another test dependency.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const candidate = new URL(`${specifier.replace(/\.js$/u, "")}.ts`, context.parentURL);
      if (existsSync(candidate)) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".ts")) {
      return { format: "module", source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform" }), shortCircuit: true };
    }
    if (url.startsWith("file:") && url.endsWith(".json")) {
      return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
    }
    return nextLoad(url, context);
  }
});

const { EquinoxRegulationRenderer } = await import("../src/components/eq-regulation-renderer.ts");
const { EquinoxRegulationDialog } = await import("../src/components/eq-regulation-dialog.ts");
const { translateRegulationDashboardText: translate } = await import("../src/data/regulation-dashboard-i18n.ts");
const { buildVtViewModel } = await import("../src/data/vt-state.ts");
const dashboard = JSON.parse(readFileSync(new URL("../src/data/dashboards/regulation/smartpi.json", import.meta.url)));
const published = JSON.parse(readFileSync(new URL("./fixtures/smartpi-diagnostics-paths.json", import.meta.url)));
const publishedPaths = new Set([
  ...published.live.map((path) => `live/${path.replaceAll(".", "/")}`),
  ...published.history.map((path) => `history/${path}`)
]);
const section = (id) => dashboard.sections.find((entry) => entry.id === id);
function* walk(value) {
  if (!value || typeof value !== "object") return;
  yield value;
  for (const child of Object.values(value)) yield* walk(child);
}
const nodes = [...walk(dashboard.sections)];
const approach = [...walk(section("anticipation"))];
const byPath = (path) => approach.find((entry) => entry.path === path);
const sectionPath = (id, path) => [...walk(section(id))].find((entry) => entry.path === path);

function assertPublished(path) {
  assert.ok(publishedPaths.has(path), `Unpublished SmartPI diagnostic path: ${path}`);
}

function assertLivePayload(value, prefix = "live") {
  for (const [key, child] of Object.entries(value ?? {})) {
    const path = `${prefix}/${key}`;
    assertPublished(path);
    if (child && typeof child === "object") assertLivePayload(child, path);
  }
}

function assertBindings(value) {
  for (const entry of walk(value)) {
    const currentPath = entry.source === "diagnostic" ? entry.path
      : typeof entry.var === "string" && entry.var.startsWith("diagnostic/") ? entry.var.slice("diagnostic/".length) : undefined;
    if (currentPath !== undefined) {
      assert.ok(currentPath.startsWith("live/"), `Current SmartPI values must use live/: ${currentPath}`);
      // A list element (`interruptions/0/reason`) is published as its list.
      assertPublished(currentPath.replace(/\/\d+(\/.*)?$/u, ""));
    }
    if (entry.entity === "$diagnostic_entity" && entry.attribute) {
      assert.ok(entry.attribute.startsWith("history/"));
      assertPublished(entry.attribute);
    }
  }
}

function renderer(live, mode = "heat") {
  assertLivePayload(live);
  const result = new EquinoxRegulationRenderer();
  result.config = { entity: "climate.test" };
  result.dashboard = dashboard;
  result.language = "en";
  result.activeSectionId = "anticipation";
  result.hass = { states: {
    "climate.test": { entity_id: "climate.test", state: mode, attributes: { temperature: 21, specific_states: { regulation_diagnostics: "sensor.diag" } } },
    ...(live === undefined ? {} : { "sensor.diag": { entity_id: "sensor.diag", state: "PI", attributes: { schema_version: published.schema_version, live } } })
  } };
  return result;
}

// Inspect Lit templates directly: this exercises renderer behavior without pretending to paint a browser.
function templateText(value) {
  if (value === undefined || value === null || typeof value === "symbol") return "";
  if (Array.isArray(value)) return value.map(templateText).join("");
  if (value.strings) return value.strings.map((part, index) => part + templateText(value.values[index])).join("");
  return String(value);
}

test("dashboard bindings and conditions use only published schema v2 paths", () => {
  assert.equal(published.schema_version, 2);
  assertBindings(dashboard.sections);
  assert.doesNotMatch(JSON.stringify(dashboard.sections), /bootstrap_status/u);
});

test("documentation examples and named diagnostic paths match the published contract", () => {
  const documentation = readFileSync(new URL("../docs/regulation-dashboard.md", import.meta.url), "utf8");
  for (const [, json] of documentation.matchAll(/```json\n([\s\S]*?)```/gu)) assertBindings(JSON.parse(json));
  for (const [, path] of documentation.matchAll(/diagnostic\/([a-zA-Z0-9_/]+)/gu)) assertPublished(path);
  for (const [, path] of documentation.matchAll(/`((?:live|history)\/[^`]+)`/gu)) {
    if (path.includes("...") || path.includes("*")) continue;
    const group = /^(.*)\{([^}]+)\}$/u.exec(path);
    for (const expanded of group ? group[2].split(",").map((leaf) => group[1] + leaf) : [path]) assertPublished(expanded);
  }
});

test("eight sections retain navigation IDs, with no legacy bindings or unused translations", () => {
  assert.deepEqual(dashboard.sections.map((entry) => entry.id), ["overview", "command", "anticipation", "model", "room_model", "learning", "health", "actions"]);
  assert.doesNotMatch(JSON.stringify(dashboard), /landing|governor|user_setpoint"\s*,\s*"source"\s*:\s*"diagnostic/iu);
  const usedKeys = new Set(nodes.flatMap((entry) => Object.entries(entry).filter(([key]) => key.endsWith("_key")).map(([, value]) => value)));
  for (const language of ["fr", "en"]) assert.deepEqual(new Set(Object.keys(dashboard.translations[language])), usedKeys);
  assert.equal(translate(dashboard, "fr-FR", section("anticipation").title_key), "Approche de consigne");
  assert.equal(translate(dashboard, "de", section("anticipation").title_key), "Target approach");
  assert.equal(translate(dashboard, "en", section("model").title_key), "Model and prediction");
});

test("Model keeps its deadband bindings; command constraints and confirmed actions remain, with nothing from the removed feed-forward trim, FF3 or twin", () => {
  const paths = (id) => [...walk(section(id))].map((entry) => entry.path).filter(Boolean);
  for (const path of ["deadband_power_source", "deadband_p_mode"]) {
    assert.ok(paths("model").includes(`live/feedforward/${path}`));
    assert.ok(!paths("anticipation").includes(`live/feedforward/${path}`));
  }
  for (const path of ["command_percent", "limited_percent", "applied_percent", "pi_percent", "ff_percent"]) assert.ok(paths("command").includes(`live/power/${path}`));
  assert.doesNotMatch(JSON.stringify(dashboard), /ff2|ff3|fftrim|twin|ownership|eta_s|eta_u/iu);
  const actions = [...walk(section("actions"))].filter((entry) => entry.type === "action");
  assert.deepEqual(actions.map((entry) => entry.service), ["vtherm_smartpi.reset_smartpi_learning", "vtherm_smartpi.force_smartpi_calibration", "vtherm_smartpi.reset_smartpi_integral"]);
  assert.ok(actions.every((entry) => entry.confirmation.enabled && entry.target.entity_id === "$climate_entity"));
});

const anticipationPaths = ["live/analysis/control/anticipation_c", "live/analysis/control/anticipation_horizon_s", "live/analysis/control/anticipation_horizon_source"];
const anticipationLive = (c, horizon, source) => ({ analysis: { control: { anticipation_c: c, anticipation_horizon_s: horizon, anticipation_horizon_source: source } } });

test("anticipation group binds the published correction, horizon and horizon source", () => {
  for (const path of anticipationPaths) {
    assertPublished(path);
    assert.ok(byPath(path), `${path} is bound in the approach section`);
  }
  const group = approach.find((entry) => entry.title_key === "groups.approach.anticipation");
  assert.ok(group);
  assert.deepEqual([...walk(group)].map((entry) => entry.path).filter(Boolean), [...anticipationPaths.slice(0, 2), "live/temperature/anticipated", anticipationPaths[2]]);
  assertPublished("live/temperature/anticipated");
  assert.equal(translate(dashboard, "fr", byPath("live/temperature/anticipated").label_key), "Température anticipée");
  assert.equal(translate(dashboard, "en", byPath("live/temperature/anticipated").label_key), "Anticipated temperature");
  assert.equal(byPath(anticipationPaths[1]).format, "duration_s");
  assert.deepEqual(Object.keys(byPath(anticipationPaths[2]).map), ["response model", "dead time", "none", "measurement pulses"]);
  assert.equal(byPath(anticipationPaths[2]).fallback_show_value, true);
  for (const language of ["en", "fr"]) {
    for (const entry of [...walk(group)].filter((node) => node.label_key || node.title_key || node.text_key)) {
      const key = entry.label_key ?? entry.title_key ?? entry.text_key;
      assert.ok(dashboard.translations[language][key], `${language} translation of ${key}`);
    }
  }
  assert.equal(translate(dashboard, "fr", "metrics.anticipation.horizon"), "Horizon d'anticipation");
  assert.equal(translate(dashboard, "en", "metrics.anticipation.horizon"), "Anticipation horizon");
});

test("the approach section no longer binds a trajectory, a filtered setpoint or a removed setpoint field", () => {
  const text = JSON.stringify(dashboard);
  assert.doesNotMatch(text, /trajectory|filtered_setpoint/iu);
  for (const path of ["live/setpoint/filtered_setpoint", "live/setpoint/trajectory_active", "live/setpoint/trajectory_source", "live/analysis/trajectory", "history/setpoint/filtered_setpoint"]) {
    assert.ok(!publishedPaths.has(path), `${path} must not be published`);
  }
  assert.ok(![...nodes].some((entry) => typeof entry.path === "string" && entry.path.startsWith("live/setpoint/") && entry.path !== "live/setpoint/boost_active"));
  const thermal = section("anticipation").items.find((entry) => entry.type === "history");
  assert.deepEqual(thermal.series.map((entry) => entry.attribute), ["history/temperature/indoor", "history/temperature/anticipated", "history/temperature/setpoint", "history/control/phase"]);
});

test("anticipation values keep their sign, zero and unit, and read as a readable duration", () => {
  for (const mode of ["heat", "cool"]) {
    const view = renderer(anticipationLive(mode === "heat" ? 0.35 : -0.4, 540, "dead time"), mode);
    assert.equal(view._formatSourceValue(byPath(anticipationPaths[0])), mode === "heat" ? "0.35 °C" : "-0.40 °C");
    assert.match(view._formatSourceValue(byPath(anticipationPaths[1])), /^9\s?m/u);
  }
  const inactive = renderer(anticipationLive(0, 0, "none"));
  assert.equal(inactive._formatSourceValue(byPath(anticipationPaths[0])), "0.00 °C");
  assert.match(inactive._formatSourceValue(byPath(anticipationPaths[1])), /^0\s?s/u);
  for (const live of [undefined, {}, anticipationLive(null, null, null)]) {
    const view = renderer(live);
    for (const path of anticipationPaths.slice(0, 2)) assert.equal(view._formatSourceValue(byPath(path)), "--");
    assert.match(templateText(view._renderStatus(byPath(anticipationPaths[2]))), /tone="?muted"?/);
  }
});

test("the four horizon sources are translated in both languages and unknown codes stay raw and neutral", () => {
  const labels = { "response model": ["Response model", "Modèle de réponse", "info"], "dead time": ["Dead time after a start", "Temps mort après un démarrage", "info"], none: ["None", "Aucun", "muted"],
    "measurement pulses": ["Measurement pulses", "Impulsions de mesure", "info"] };
  for (const [code, [english, french, tone]] of Object.entries(labels)) {
    const view = renderer(anticipationLive(0.2, 300, code));
    for (const [language, label] of [["en", english], ["fr", french]]) {
      view.language = language;
      const text = templateText(view._renderStatus(byPath(anticipationPaths[2])));
      assert.ok(text.includes(label), `${language} ${code}`);
      assert.doesNotMatch(text, /status-pill raw/u);
      assert.match(text, new RegExp(`tone="?${tone}"?`, "u"));
    }
  }
  const view = renderer(anticipationLive(0, 0, "future_source"));
  const text = templateText(view._renderStatus(byPath(anticipationPaths[2])));
  assert.match(text, /future_source/);
  assert.match(text, /tone="?muted"?/);
  assert.doesNotMatch(text, /tone="?warning"?|tone="?danger"?/);
});

test("the heating balance is gone and the near band source is labelled in both languages", () => {
  assert.doesNotMatch(JSON.stringify(dashboard), /heating_balance|heating balance|Bilan de chauffe/iu);
  const source = sectionPath("health", "live/analysis/control/near_band_source");
  assertPublished(source.path);
  const view = renderer({ analysis: { control: { near_band_source: "no response model" } } });
  for (const [language, label] of [["en", "No response model"], ["fr", "Sans modèle de réponse"]]) {
    view.language = language;
    const text = templateText(view._renderStatus(source));
    assert.ok(text.includes(label), language);
    assert.doesNotMatch(text, /status-pill raw/u);
  }
  assert.ok(!("fallback_deadtime" in source.map));
});

test("No label names a setpoint-trajectory state that SmartPI does not publish", () => {
  const labelKeys = [...walk(dashboard.sections)].map((entry) => entry.label_key).filter(Boolean);
  assert.ok(labelKeys.every((key) => !/trajectory/u.test(key)));
  for (const language of ["en", "fr"]) assert.ok(Object.keys(dashboard.translations[language]).every((key) => !/trajectory/u.test(key)));
});

test("HEAT/COOL preserve physical temperatures and show powers without a ratio conversion", () => {
  for (const mode of ["heat", "cool"]) {
    const view = renderer({ power: { applied_percent: 45 }, ...anticipationLive(0.5, 300, "response model") }, mode);
    assert.equal(view._formatSourceValue(byPath(anticipationPaths[0])), "0.50 °C");
    assert.equal(view._formatSourceValue(nodes.find((entry) => entry.path === "live/power/applied_percent")), "45.0 %");
    assert.equal(view._formatSourceValue(byPath("temperature")), "21.00 °C");
  }
  for (const entry of nodes.filter((entry) => entry.path?.startsWith("live/power/") && entry.path.endsWith("_percent"))) assert.equal(entry.value_multiplier, undefined);
});

test("PI gains display the published Ti in minutes and keep unavailable values absent", () => {
  const gains = section("command").items.find((entry) => entry.title_key === "groups.command.gains");
  assert.equal(gains.columns, 3);
  assert.deepEqual(gains.metrics.map((entry) => entry.path), ["live/control/kp", "live/control/ki", "live/control/ti_min", "live/analysis/control/gain_delay_s", "live/analysis/control/gain_closed_loop_time_s"]);
  const ti = gains.metrics[2];
  const view = renderer({ control: { kp: 0.3, ki: 0.01, ti_min: 30 } });
  assert.equal(view._formatSourceValue(ti), "30.0 min");
  // Ti must be displayed from diagnostics, without recomputing Kp/Ki in the card.
  const supplied = renderer({ control: { kp: 0.3, ki: 0.01, ti_min: 27.5 } });
  assert.equal(supplied._formatSourceValue(ti), "27.5 min");
  for (const live of [undefined, {}, { control: { kp: 0.3, ki: 0, ti_min: null } }, { control: { kp: 0.3, ki: -0.01, ti_min: null } }]) assert.equal(renderer(live)._formatSourceValue(ti), "--");
});

test("the gain delay, its source and the closed-loop time sit next to the PI gains and stay neutral when absent", () => {
  const gains = section("command").items.find((entry) => entry.title_key === "groups.command.gains");
  const [delay, loop] = gains.metrics.slice(3);
  const view = renderer({ analysis: { control: { gain_delay_s: 900, gain_delay_source: "dead time", gain_closed_loop_time_s: 2700 } } });
  assert.equal(view._formatSourceValue(delay), "15 min");
  assert.equal(view._formatSourceValue(loop), "45 min");
  const source = sectionPath("command", "live/analysis/control/gain_delay_source");
  assert.deepEqual(source.visible_if, { var: "diagnostic/live/analysis/control/gain_delay_source" });
  for (const [language, label, text, delayLabel, loopLabel] of [
    ["en", "Source of the dead time of the gains", /Dead time after a start/, "Dead time of the gains", /^Closed-loop time \(λ\)$/],
    ["fr", "Origine du temps mort des gains", /Temps mort après un démarrage/, "Temps mort des gains", /^Temps de boucle fermée \(λ\)$/]]) {
    view.language = language;
    assert.match(templateText(view._renderStatus(source)), text);
    assert.equal(translate(dashboard, language, delay.label_key), delayLabel);
    assert.match(translate(dashboard, language, loop.label_key), loopLabel);
    assert.equal(translate(dashboard, language, source.label_key), label);
  }
  for (const live of [undefined, {}, { analysis: { control: { gain_delay_s: null, gain_delay_source: null, gain_closed_loop_time_s: null } } }]) {
    const none = renderer(live);
    assert.equal(none._formatSourceValue(delay), "--");
    assert.equal(none._formatSourceValue(loop), "--");
  }
  const future = renderer({ analysis: { control: { gain_delay_source: "future_source" } } });
  assert.match(templateText(future._renderStatus(source)), /future_source/);
  assert.match(templateText(future._renderStatus(source)), /tone="?muted"?/);
});

test("full collection bars do not imply completed learning", () => {
  const view = renderer({ learning: { stage: "bootstrap", bootstrap_progress_percent: 100,
    emea_samples_a: 5, emea_samples_b: 5, bootstrap_target_a: 5, bootstrap_target_b: 5 } });
  const stage = sectionPath("learning", "live/learning/stage");
  assert.match(templateText(view._renderStatus(stage)), /Initial learning/);
  assert.ok(!nodes.some((item) => item.path === "live/learning/bootstrap_progress_percent"));
  const gauges = [...walk(section("learning"))].filter((item) => item.target?.path?.startsWith("live/learning/bootstrap_target_"));
  for (const gauge of gauges) assert.match(templateText(view._renderItem(gauge)), /100%/);
  const note = section("learning").items.find((item) => item.text_key === "notes.learning.bootstrap");
  assert.match(templateText(view._renderItem(note)), /Reaching a target does not guarantee validation/);
  assert.match(templateText(view._renderItem(note)), /additional measurements/);
});

test("initial sample targets remain published values and early A publication follows the stage", () => {
  for (const [targetA, targetB, expectedA] of [[5, 5, "80%"], [6, 4, "67%"]]) {
    const view = renderer({ learning: {
      stage: "bootstrap", emea_samples_a: 4, emea_samples_b: targetB, bootstrap_target_a: targetA,
      bootstrap_target_b: targetB, accepted_updates_a: 0, bootstrap_progress_percent: 80
    } });
    const gauges = [...walk(section("learning"))].filter((item) => item.type === "progress");
    const a = gauges.find((item) => item.target?.path === "live/learning/bootstrap_target_a");
    const b = gauges.find((item) => item.target?.path === "live/learning/bootstrap_target_b");
    assert.ok(templateText(view._renderItem(a)).includes(expectedA));
    assert.match(templateText(view._renderItem(b)), /100%/);
    view.hass.states["sensor.diag"].attributes.live.learning.stage = "learning";
    view.hass.states["sensor.diag"].attributes.live.learning.accepted_updates_a = 1;
    assert.equal(templateText(view._renderItem(a)), "");
    assert.equal(templateText(view._renderItem(b)), "");
    assert.match(templateText(view._renderStatus(sectionPath("learning", "live/learning/stage"))), /Model refinement/);
    const note = section("learning").items.find((item) => item.text_key === "notes.learning.bootstrap");
    assert.equal(templateText(view._renderItem(note)), "");
  }
});

test("initial collection keeps unknown targets absent and accepts a zero count", () => {
  const gauges = [...walk(section("learning"))].filter((item) => item.target?.path?.startsWith("live/learning/bootstrap_target_"));
  for (const target of [undefined, null]) {
    const view = renderer({ learning: { stage: "bootstrap", emea_samples_a: 4, emea_samples_b: 5,
      bootstrap_target_a: target, bootstrap_target_b: target } });
    for (const gauge of gauges) assert.match(templateText(view._renderItem(gauge)), /class="value">--/);
  }
  const view = renderer({ learning: { stage: "bootstrap", emea_samples_a: 0, emea_samples_b: 0,
    bootstrap_target_a: 5, bootstrap_target_b: 5 } });
  for (const gauge of gauges) assert.match(templateText(view._renderItem(gauge)), /class="value">0%/);
});

test("a learning block of any cause shows its cause and the note, keeps the collection, and an unblocked learning shows enabled", () => {
  const note = section("learning").items.find((item) => item.text_key === "notes.learning.blocked");
  const gauge = [...walk(section("learning"))].find((item) => item.target?.path === "live/learning/bootstrap_target_a");
  for (const id of ["overview", "learning"]) {
    const status = sectionPath(id, "live/learning/block_reason");
    assert.equal(status.label_key, "metrics.learning_enabled", id);
    for (const [reason, english, french] of [
      [undefined, /Enabled/, /Actif/],
      [null, /Enabled/, /Actif/],
      ["paused", /Paused/, /En pause/],
      ["disturbance", /Disturbance/, /Perturbation/],
      ["heating unavailable", /Heating unavailable/, /Chauffage indisponible/],
      ["water temperature missing", /Water temperature missing/, /Température de l'eau manquante/],
      ["waiting for water sample", /Waiting for the first water sample/, /En attente du premier relevé d'eau/]
    ]) {
      const view = renderer({ learning: { enabled: true, block_reason: reason, stage: "bootstrap", emea_samples_a: 4, bootstrap_target_a: 5 } });
      assert.match(templateText(view._renderStatus(status)), english, `${id} ${reason}`);
      assert.equal(templateText(view._renderItem(note)) !== "", Boolean(reason), `${reason}`);
      assert.match(templateText(view._renderItem(gauge)), /80%/);
      view.language = "fr";
      assert.match(templateText(view._renderStatus(status)), french, `${id} ${reason}`);
      if (reason) assert.match(templateText(view._renderItem(note)), /suspendu/);
    }
  }
  assert.equal(sectionPath("actions", "live/learning/enabled"), undefined);
});

test("thermal protection cut explains forced heating shutdown in both sections and languages", () => {
  for (const language of ["en", "fr"]) {
    const view = renderer({ temperature: { integral_mode: "I:OVERRIDE(guard_cut)" } });
    view.language = language;
    for (const id of ["overview", "health"]) {
      const rendered = templateText(view._renderStatus(sectionPath(id, "live/temperature/integral_mode")));
      assert.match(rendered, language === "fr" ? /Coupure de protection thermique/ : /Thermal protection cut/);
      assert.match(rendered, language === "fr" ? /excès d'intégrale diminue/ : /excess integral decreases/);
      assert.match(rendered, language === "fr" ? /conservant la correction utile/ : /retaining the useful correction/);
      assert.match(rendered, /tone="?warning"?/);
      assert.doesNotMatch(rendered, /I:OVERRIDE/);
    }
  }
});

test("dead time waiting age follows detector state and retained outcomes stay separate", () => {
  const age = sectionPath("model", "live/analysis/deadtime/waiting_elapsed_s");
  const state = sectionPath("model", "live/analysis/deadtime/state");
  for (const mode of ["heat", "cool"]) {
    for (const [code, expected] of [["WAITING_HEAT_RESPONSE", "Waiting for a temperature rise"], ["WAITING_COOL_RESPONSE", "Waiting for a temperature drop"]]) {
      const view = renderer({ analysis: { deadtime: {
        state: code, waiting_elapsed_s: 43200, heat_last_outcome: "detected", cool_last_outcome: "aborted"
      } } }, mode);
      assert.match(templateText(view._renderStatus(state)), new RegExp(expected));
      assert.equal(view._formatSourceValue(age), "12 hr");
      assert.match(templateText(view._renderItem(age)), /12 hr/);
      assert.match(templateText(view._renderStatus(sectionPath("model", "live/analysis/deadtime/heat_last_outcome"))), /Detected/);
      assert.match(templateText(view._renderStatus(sectionPath("model", "live/analysis/deadtime/cool_last_outcome"))), /Interrupted/);
    }
    for (const code of ["OFF", "HEATING", "COOLING", "future_state"]) {
      const view = renderer({ analysis: { deadtime: { state: code, waiting_elapsed_s: 43200 } } }, mode);
      assert.equal(templateText(view._renderItem(age)), "");
    }
  }
});

test("one dead time row, its reliability and its last outcome follow the mode, with nothing about the dead time after a stop", () => {
  const rows = [["live/model/deadtime_heat_s", "live/model/deadtime_cool_s"], ["live/model/deadtime_heat_reliable", "live/model/deadtime_cool_reliable"],
    ["live/analysis/deadtime/heat_last_outcome", "live/analysis/deadtime/cool_last_outcome"]];
  for (const [mode, visibleIndex] of [["heat", 0], ["cool", 1], ["off", 0]]) {
    const view = renderer({}, mode);
    for (const pair of rows) {
      const shown = pair.filter((path) => view._conditionMatches(sectionPath("model", path).visible_if));
      assert.deepEqual(shown, [pair[visibleIndex]], `${mode} ${pair[0]}`);
    }
  }
  const [heat, cool] = rows[0].map((path) => sectionPath("model", path));
  assert.equal(heat.label_key, cool.label_key);
  assert.equal(translate(dashboard, "en", heat.label_key), "Dead time after a start");
  assert.equal(translate(dashboard, "fr", heat.label_key), "Temps mort après un démarrage");
  assert.doesNotMatch(JSON.stringify(dashboard), /deadtime_stop/u);
  assert.ok(!publishedPaths.has("live/calibration/deadtime_stop_s"));
});

test("dead time outcomes distinguish timeout and interruption from a model failure", () => {
  for (const channel of ["heat", "cool"]) {
    const item = sectionPath("model", `live/analysis/deadtime/${channel}_last_outcome`);
    for (const [outcome, label, tone] of [["detected", "Detected", "ok"], ["timeout", "Timed out", "warning"], ["aborted", "Interrupted", "muted"]]) {
      const view = renderer({ analysis: { deadtime: { [`${channel}_last_outcome`]: outcome } } });
      const rendered = templateText(view._renderStatus(item));
      assert.match(rendered, new RegExp(label));
      assert.match(rendered, new RegExp(`tone="?${tone}"?`));
      assert.doesNotMatch(rendered, /tone="?danger"?/);
    }
  }
});

test("null response model values remain absent, while zero remains valid", () => {
  const dead = sectionPath("model", "live/model/dead_time_s");
  const constant = sectionPath("model", "live/model/response_time_constant_s");
  const effective = sectionPath("model", "live/analysis/control/effective_dead_time_s");
  const source = sectionPath("model", "live/model/response_source");
  const outcome = sectionPath("model", "live/analysis/deadtime/cool_last_outcome");
  for (const live of [undefined, {}, { analysis: { deadtime: { state: "OFF" } } }, {
    model: { dead_time_s: null, response_time_constant_s: null, response_source: null },
    analysis: { control: { effective_dead_time_s: null }, deadtime: { cool_last_outcome: null } }
  }]) {
    const view = renderer(live);
    for (const item of [dead, constant, effective]) assert.equal(view._formatSourceValue(item), "--");
    for (const item of [source, outcome]) {
      const rendered = templateText(view._renderStatus(item));
      assert.match(rendered, /--/);
      assert.match(rendered, /tone="?muted"?/);
      assert.doesNotMatch(rendered, /Detected|Timed out|Measurement pulses/);
    }
  }
  const view = renderer({ model: { dead_time_s: 0, response_time_constant_s: 0 },
    analysis: { deadtime: { state: "WAITING_HEAT_RESPONSE", waiting_elapsed_s: 0 } } });
  assert.equal(view._formatSourceValue(dead), "0 sec");
  assert.equal(view._formatSourceValue(constant), "0 sec");
  assert.match(templateText(view._renderItem(sectionPath("model", "live/analysis/deadtime/waiting_elapsed_s"))), /0 sec/);
});

test("learning reasons and integral unwind modes translate with neutral future fallbacks", () => {
  const lastReason = sectionPath("learning", "live/learning/last_reason");
  for (const param of ["a", "b"]) {
    const view = renderer({ learning: { last_reason: `skip: response transient (${param})` } });
    assert.match(templateText(view._renderStatus(lastReason)), new RegExp(`Settling before a${param === "a" ? "n" : ""} ${param.toUpperCase()} measurement`));
  }
  const integral = ["overview", "health"].map((id) => sectionPath(id, "live/temperature/integral_mode"));
  for (const [code, label] of [["I:UNWIND(SAT_HI)", "Integral unwind at the upper limit"], ["I:UNWIND(SAT_LO)", "Integral unwind at the lower limit"]]) {
    const view = renderer({ temperature: { integral_mode: code } });
    for (const item of integral) {
      assert.match(templateText(view._renderStatus(item)), new RegExp(label));
      view.language = "fr";
      assert.match(templateText(view._renderStatus(item)), /Décharge intégrale/);
      view.language = "en";
    }
  }
  const future = renderer({ temperature: { integral_mode: "future_integral" }, learning: { last_reason: "future_learning", stage: "future_stage" },
    model: { response_source: "future_source" }, analysis: { deadtime: { state: "future_state", cool_last_outcome: "future_outcome" } } });
  for (const item of [...integral, lastReason, sectionPath("learning", "live/learning/stage"), sectionPath("model", "live/model/response_source"),
    sectionPath("model", "live/analysis/deadtime/state"), sectionPath("model", "live/analysis/deadtime/cool_last_outcome")]) {
    const rendered = templateText(future._renderStatus(item));
    assert.match(rendered, /future_/);
    assert.match(rendered, /tone="?muted"?/);
    assert.doesNotMatch(rendered, /tone="?warning"?|tone="?danger"?/);
  }
});

const calibrationHero = section("overview").items.find((item) => item.subtitle_key === "hero.overview.calibration");
const heroShown = (item, live) => templateText(renderer(live)._renderItem(item)) !== "";

test("the calibration message follows the plain lowercase calibration states, whatever their case", () => {
  for (const state of ["idle", "Idle", "IDLE", null, undefined]) {
    assert.equal(heroShown(calibrationHero, { control: { phase: "Stable" }, calibration: { state } }), false, String(state));
  }
  for (const state of ["waiting", "rest", "full power", "stop", "Rest"]) {
    assert.equal(heroShown(calibrationHero, { control: { phase: "Stable" }, calibration: { state } }), true, state);
  }
  assert.equal(heroShown(calibrationHero, { control: { phase: "Calibration" }, calibration: { state: "idle" } }), true);
  const others = section("overview").items.filter((item) => ["hero.overview.bootstrap", "hero.overview.pulses", "hero.overview.degraded"].includes(item.subtitle_key));
  assert.equal(heroShown(others[0], { control: { phase: "Hysteresis" }, calibration: { state: "idle" } }), true);
  assert.equal(heroShown(others[1], { control: { phase: "Learning" }, calibration: { state: "idle" } }), true);
  assert.equal(heroShown(others[1], { control: { phase: "Learning" }, calibration: { state: "rest" } }), false);
  assert.equal(heroShown(others[2], { control: { phase: "Learning" }, learning: { stage: "degraded" }, calibration: { state: "idle" } }), false);
  assert.equal(heroShown(others[2], { control: { phase: "Stable" }, learning: { stage: "degraded" }, calibration: { state: "idle" } }), true);
  assert.doesNotMatch(JSON.stringify(dashboard.sections), /"Idle"/u);
});

test("the main card reports a SmartPI calibration only while one runs", () => {
  const attributes = (phase, state) => ({ entity_id: "sensor.diag", state: "stable", attributes: { schema_version: 2, live: { control: { phase }, calibration: { state } } } });
  const climate = { entity_id: "climate.test", state: "heat", attributes: { configuration: { proportional_function: "smartpi" }, specific_states: { regulation_diagnostics: "sensor.diag" } } };
  const messages = (phase, state) => buildVtViewModel({ entity: "climate.test" }, { states: { "climate.test": climate, "sensor.diag": attributes(phase, state) } }, climate)
    .messages.map((message) => message.key);
  for (const state of ["idle", "Idle", "IDLE"]) assert.ok(!messages("Stable", state).includes("smartpi_calibration"), state);
  assert.ok(!messages("Learning", "idle").includes("smartpi_calibration"));
  for (const state of ["waiting", "rest", "full power", "stop"]) assert.ok(messages("Stable", state).includes("smartpi_calibration"), state);
  assert.ok(messages("Calibration", "idle").includes("smartpi_calibration"));
});

test("the main card reports a calibration in progress whether SmartPI started it or the user requested it", () => {
  const climate = { entity_id: "climate.test", state: "heat", attributes: { configuration: { proportional_function: "smartpi" }, specific_states: { regulation_diagnostics: "sensor.diag" } } };
  const messages = (automatic, state) => {
    const diagnostics = { entity_id: "sensor.diag", state: "stable", attributes: { schema_version: 2, live: { control: { phase: "Stable" }, calibration: { automatic, state } } } };
    return buildVtViewModel({ entity: "climate.test" }, { states: { "climate.test": climate, "sensor.diag": diagnostics } }, climate).messages.map((message) => message.key);
  };
  for (const automatic of [true, false]) {
    for (const state of ["waiting", "rest", "full power", "stop"]) {
      assert.ok(messages(automatic, state).includes("smartpi_calibration"), `${automatic} ${state}`);
    }
    assert.ok(!messages(automatic, "idle").includes("smartpi_calibration"), `${automatic} idle`);
  }
});

test("the calibration message uses the vertical tune icon with the info tone", () => {
  const source = readFileSync(new URL("../src/components/eq-main-card.ts", import.meta.url), "utf8");
  assert.match(source, /smartpi_calibration: \{ icon: "mdi:tune-vertical", tone: "info" \}/u);
});

test("the calibration block shows the pulses, the result, the reading against the values in use and the corrections", () => {
  const paths = [...walk(section("health"))].map((entry) => entry.path).filter(Boolean);
  for (const leaf of ["state", "pulses_done", "result", "last_request", "last_time", "reading_a", "in_force_a", "reading_b", "in_force_b", "reading_lag_s", "in_force_lag_s", "corrected", "automatic", "automatic_status", "interruptions/0/reason", "interruptions/0/at"]) {
    assert.ok(paths.includes(`live/calibration/${leaf}`), leaf);
  }
  assert.doesNotMatch(JSON.stringify(dashboard), /autocalib|retry_count|response_lag/u);
  const live = { calibration: { state: "full power", pulses_done: 2, result: "readings agree", last_request: "refused: learning paused",
    reading_a: 0.0123, in_force_a: 0.02, reading_lag_s: 900, in_force_lag_s: 1500 } };
  const view = renderer(live);
  const render = (leaf) => templateText(view._renderStatus(sectionPath("health", `live/calibration/${leaf}`)));
  for (const [language, state, result, request] of [["en", /Pulse: full power/, /Two readings agree/, /Refused: learning paused/], ["fr", /Impulsion : pleine puissance/, /Deux lectures concordent/, /Refusée : apprentissage en pause/]]) {
    view.language = language;
    assert.match(render("state"), state);
    assert.match(render("result"), result);
    assert.match(render("last_request"), request);
  }
  view.language = "en";
  assert.ok(!JSON.stringify(dashboard).includes("too soon"));
  const origin = sectionPath("health", "live/calibration/automatic");
  const interruption = sectionPath("health", "live/calibration/interruptions/0/reason");
  const interruptionTime = sectionPath("health", "live/calibration/interruptions/0/at");
  for (const [language, automatic, text] of [["en", true, /Automatic/], ["en", false, /Requested/], ["fr", true, /Automatique/], ["fr", false, /Demandée/]]) {
    view.language = language;
    view.hass.states["sensor.diag"].attributes.live.calibration.automatic = automatic;
    assert.match(templateText(view._renderItem(origin)), text);
  }
  for (const [language, status, text] of [["en", "waiting: quiet night", /quiet night/], ["fr", "home position unknown", /domicile inconnue/], ["en", "attempts used", /Attempts used/]]) {
    view.language = language;
    view.hass.states["sensor.diag"].attributes.live.calibration.automatic_status = status;
    assert.match(templateText(view._renderItem(sectionPath("health", "live/calibration/automatic_status"))), text);
  }
  view.language = "en";
  const calibration = view.hass.states["sensor.diag"].attributes.live.calibration;
  calibration.interruptions = [];
  assert.equal(templateText(view._renderItem(interruption)), "");
  calibration.interruptions = [{ reason: "setpoint change", at: "2026-11-20T03:10:00" }];
  assert.match(templateText(view._renderItem(interruption)), /Setpoint changed/);
  assert.ok(view._conditionMatches(interruptionTime.visible_if));
  assert.match(templateText(view._renderMetric(interruptionTime)), /Interruption time[\s\S]*3:10/);
  calibration.interruptions = [];
  assert.ok(!view._conditionMatches(interruptionTime.visible_if));
  calibration.interruptions = [{ reason: "setpoint change", at: "2026-11-20T03:10:00" }];
  calibration.result = "";
  assert.equal(templateText(view._renderItem(origin)), "");
  calibration.result = "readings agree";
  assert.equal(view._formatSourceValue(sectionPath("health", "live/calibration/pulses_done")), "2");
  assert.equal(view._formatSourceValue(sectionPath("health", "live/calibration/reading_a")), "0.738 °C/h");
  assert.match(view._formatSourceValue(sectionPath("health", "live/calibration/in_force_lag_s")), /^25 min/u);
  const corrected = sectionPath("health", "live/calibration/corrected");
  // `corrected` is a list of plain names, read by the status as its comma-joined text.
  for (const [list, label] of [[[], /Nothing corrected/], [["heating rate"], /Heating rate/]]) {
    view.hass.states["sensor.diag"].attributes.live.calibration.corrected = list;
    assert.match(templateText(view._renderItem(corrected)), label);
  }
  view.hass.states["sensor.diag"].attributes.live.calibration.result = null;
  assert.equal(templateText(view._renderItem(corrected)), "");
  assert.match(render("state"), /Pulse/);
  view.hass.states["sensor.diag"].attributes.live.calibration.state = "idle";
  assert.match(render("state"), /No calibration in progress/);
});

test("the calibration block says what a calibration in progress waits for, and nothing otherwise", () => {
  const item = sectionPath("health", "live/calibration/waiting_reason");
  const reasons = [
    ["learning blocked", /End of the learning block/, /Fin du blocage de l'apprentissage/],
    ["quiet night", /Quiet night/, /Nuit calme/],
    ["steady setpoint", /Setpoint steady for 1 h/, /Consigne stable depuis 1 h/],
    ["setpoint history", /Hours without a setpoint change/, /Heures sans changement de consigne/],
    ["heating cut expected", /Hours without an expected heating cut/, /Heures sans coupure de chauffage prévue/],
    ["pulse start conditions", /Start conditions of the pulse/, /Conditions de départ de l'impulsion/],
    ["another reason", /another reason/, /another reason/]
  ];
  for (const [waiting_reason, english, french] of reasons) {
    const view = renderer({ calibration: { state: "waiting", waiting_reason } });
    assert.ok(view._conditionMatches(item.visible_if), waiting_reason);
    assert.match(templateText(view._renderStatus(item)), english);
    view.language = "fr";
    assert.match(templateText(view._renderStatus(item)), french);
  }
  for (const calibration of [{ state: "idle", waiting_reason: null }, { state: "rest" }]) {
    assert.equal(templateText(renderer({ calibration })._renderItem(item)), "");
  }
});

test("the calibration block judges the response model and keeps the words of earlier versions", () => {
  const view = renderer({ calibration: { state: "idle", result: "response confirmed", response_confirmed: true, responses_read: 2, heating_rate_reading: "disagree", automatic_status: "waiting: quiet night (response not confirmed)" } });
  const item = (leaf) => sectionPath("health", `live/calibration/${leaf}`);
  const calibration = view.hass.states["sensor.diag"].attributes.live.calibration;
  for (const [language, result, text] of [["en", "response confirmed", /Response confirmed/], ["fr", "response confirmed", /Réponse confirmée/], ["en", "readings agree", /Two readings agree/], ["en", "pulses done", /Three pulses without a confirmed response/], ["fr", "pulses done", /Trois impulsions sans réponse confirmée/]]) {
    view.language = language;
    calibration.result = result;
    assert.match(templateText(view._renderStatus(item("result"))), text, `${language} ${result}`);
  }
  for (const [language, value, text] of [["en", true, /Confirmed/], ["en", false, /Not confirmed/], ["fr", false, /Non confirmé/]]) {
    view.language = language;
    calibration.response_confirmed = value;
    assert.ok(view._conditionMatches(item("response_confirmed").visible_if), String(value));
    assert.match(templateText(view._renderItem(item("response_confirmed"))), text);
  }
  for (const value of [null, undefined]) {
    calibration.response_confirmed = value;
    assert.ok(!view._conditionMatches(item("response_confirmed").visible_if), String(value));
  }
  view.language = "en";
  for (const [reading, text] of [["agree", /The readings agree/], ["disagree", /The readings disagree/], ["not read", /Not read/]]) {
    calibration.heating_rate_reading = reading;
    assert.match(templateText(view._renderItem(item("heating_rate_reading"))), text, reading);
  }
  calibration.heating_rate_reading = null;
  assert.equal(templateText(view._renderItem(item("heating_rate_reading"))), "");
  for (const [language, status, text] of [["en", "waiting: quiet night (response not confirmed)", /response not confirmed/], ["fr", "waiting: quiet night (response not confirmed)", /réponse non confirmée/], ["en", "waiting: quiet night (first model not measured)", /first model not measured/]]) {
    view.language = language;
    calibration.automatic_status = status;
    assert.match(templateText(view._renderItem(item("automatic_status"))), text, `${language} ${status}`);
  }
  assert.equal(view._formatSourceValue(item("responses_read")), "2");
});

test("the response model sits next to the dead times with its source, confidence and prediction error", () => {
  const view = renderer({ model: { dead_time_s: 300, response_time_constant_s: 1200, response_source: "measurement pulses", response_confidence: "dead time assumed" },
    analysis: { control: { effective_dead_time_s: 900 }, learning: { response_model: { prediction_rms_c: 0.042 } } } });
  assert.match(view._formatSourceValue(sectionPath("model", "live/model/dead_time_s")), /^5 min/u);
  assert.match(view._formatSourceValue(sectionPath("model", "live/model/response_time_constant_s")), /^20 min/u);
  assert.match(view._formatSourceValue(sectionPath("model", "live/analysis/control/effective_dead_time_s")), /^15 min/u);
  assert.equal(view._formatSourceValue(sectionPath("model", "live/analysis/learning/response_model/prediction_rms_c")), "0.042 °C");
  for (const [language, source, confidence] of [["en", /Measurement pulses/, /Dead time assumed/], ["fr", /Impulsions de mesure/, /Temps mort supposé/]]) {
    view.language = language;
    assert.match(templateText(view._renderStatus(sectionPath("model", "live/model/response_source"))), source);
    assert.match(templateText(view._renderStatus(sectionPath("model", "live/model/response_confidence"))), confidence);
  }
  const items = section("model").items;
  const deadTimes = items.findIndex((item) => [...walk(item)].some((entry) => entry.path === "live/model/deadtime_heat_s"));
  assert.equal(items[deadTimes + 1].text_key, "notes.model.parameters");
  assert.equal(items[deadTimes + 2].title_key, "groups.model.response");
});

test("the learning block reason, the direct-start labels, the cut mode and the new integral holds are translated", () => {
  const checks = [
    ["learning", "live/learning/block_reason", { learning: { block_reason: "heating unavailable" } }, /Heating unavailable/, /Chauffage indisponible/],
    ["learning", "live/learning/block_reason", { learning: { block_reason: "disturbance" } }, /Disturbance/, /Perturbation/],
    ["learning", "live/learning/stage", { learning: { stage: "measurement pulses" } }, /Measurement pulses/, /Impulsions de mesure/],
    ["model", "live/model/confidence", { model: { confidence: "ab_learning" } }, /Initial model learning/, /Apprentissage initial du modèle/],
    ["health", "live/control/mode", { control: { mode: "heating cut above the setpoint" } }, /Heating cut above the setpoint/, /Chauffage coupé au-dessus de la consigne/],
    ["health", "live/temperature/integral_hold_source", { temperature: { integral_hold_source: "calibration_recovery" } }, /calibration pulse/, /impulsion de calibration/],
    ["health", "live/temperature/integral_hold_source", { temperature: { integral_hold_source: "heating_unavailable" } }, /Heating unavailable/, /Chauffage indisponible/],
    ["health", "live/temperature/integral_hold_source", { temperature: { integral_hold_source: "heating_unavailable_resume" } }, /Resume after heating unavailable/, /Reprise après chauffage indisponible/],
    ["health", "live/temperature/integral_hold_mode", { temperature: { integral_hold_mode: "heating_unavailable_resume" } }, /Resume after heating unavailable/, /Reprise après chauffage indisponible/],
    ["overview", "live/temperature/integral_mode", { temperature: { integral_mode: "I:HOLD(heating_unavailable_resume)" } }, /Integral held/, /Intégrale maintenue/]
  ];
  for (const [id, path, live, english, french] of checks) {
    const view = renderer(live);
    const item = sectionPath(id, path);
    assert.match(templateText(view._renderStatus(item)), english, path);
    view.language = "fr";
    assert.match(templateText(view._renderStatus(item)), french, path);
    assert.doesNotMatch(templateText(view._renderStatus(item)), /status-pill raw/u);
  }
});

test("hot-water heating shows its group in Command only when the option is on, and translates its learning reasons", () => {
  const group = section("command").items.find((item) => item.title_key === "groups.command.water");
  assert.ok(group);
  const text = (live, language = "en") => {
    const view = renderer(live);
    view.language = language;
    return templateText(view._renderItem(group));
  };
  for (const live of [undefined, { water: { mode: "off", emitter: null, water_temperature: null, heat_output_factor: 1, water_too_cold: false } }, { water: { emitter: "floor" } }]) {
    assert.equal(text(live), "");
  }
  const withSensor = { water: { mode: "with sensor", emitter: "radiator", water_temperature: 52.3, heat_output_factor: 0.456, water_too_cold: true } };
  assert.match(text(withSensor), /With water sensor/);
  assert.match(text(withSensor), /Radiator/);
  assert.match(text(withSensor), /52\.3/);
  assert.match(text(withSensor), /46\s*%/);
  assert.match(text(withSensor), /Yes: heating rate not learned/);
  assert.match(text(withSensor, "fr"), /Avec sonde d'eau/);
  assert.match(text(withSensor, "fr"), /Eau trop froide/);
  const withoutSensor = text({ water: { mode: "without sensor", emitter: "floor", water_temperature: null, heat_output_factor: 1, water_too_cold: false } });
  assert.match(withoutSensor, /Without water sensor/);
  assert.match(withoutSensor, /Floor heating/);
  assert.match(withoutSensor, /100\s*%/);
  const lastReason = sectionPath("learning", "live/learning/last_reason");
  const blockReason = sectionPath("learning", "live/learning/block_reason");
  for (const [item, live, english, french] of [
    [lastReason, { learning: { last_reason: "skip: water too cold" } }, /Water too cold: measure skipped/, /Eau trop froide : mesure ignorée/],
    [lastReason, { learning: { last_reason: "skip: water output limited" } }, /Emitter output limited/, /Puissance de l'émetteur limitée/],
    [lastReason, { learning: { last_reason: "skip: b low late in passive period" } }, /Cooling too far along/, /Refroidissement trop avancé/],
    [lastReason, { learning: { last_reason: "skip: b passive period not observed" } }, /Cooling started during a stop/, /Refroidissement commencé pendant un arrêt/],
    [blockReason, { learning: { block_reason: "water temperature missing" } }, /Water temperature missing/, /Température de l'eau manquante/],
    [blockReason, { learning: { block_reason: "waiting for water sample" } }, /Waiting for the first water sample/, /En attente du premier relevé d'eau/]
  ]) {
    const view = renderer(live);
    assert.match(templateText(view._renderStatus(item)), english);
    view.language = "fr";
    assert.match(templateText(view._renderStatus(item)), french);
  }
});

// Recorded but not drawn: the PI sum is shown as its proportional and integral terms.
const recordedOnly = new Set(["history/power/pi_percent"]);

test("history draws every published Recorder path except the recorded-only ones and keeps compact approach graphs separate", () => {
  const histories = nodes.filter((entry) => entry.type === "history");
  const diagnosticPaths = new Set(histories.flatMap((entry) => entry.series).filter((entry) => entry.entity === "$diagnostic_entity").map((entry) => entry.attribute));
  assert.equal(published.source.version, "1.0-dev");
  assert.deepEqual(diagnosticPaths, new Set(published.history.map((path) => `history/${path}`).filter((path) => !recordedOnly.has(path))));
  const [thermal, command] = section("anticipation").items.filter((entry) => entry.type === "history");
  assert.equal(thermal.range, "6h");
  assert.equal(command.range, thermal.range);
  assert.ok(thermal.series.every((entry) => entry.scale_group === "temperature" && (entry.unit === "°C" || entry.attribute === "history/control/phase")));
  assert.ok(command.series.every((entry) => entry.scale_group === "power" && entry.unit === "%"));
  const view = renderer({});
  const config = view._betterHistoryConfig(thermal);
  assert.equal(config.debugPerformance, false);
  assert.ok(config.series.every((entry) => entry.entity === "sensor.diag"));
  assert.equal(config.series.length, 4);
  assert.ok(config.series.some((entry) => entry.attribute.join("/") === "history/temperature/anticipated"));
  assert.ok(config.series.some((entry) => entry.attribute.join("/") === "history/temperature/setpoint"));
});

test("command histories resolve integral and PI gains with distinct physical scales and translated labels", () => {
  const histories = section("command").items.filter((entry) => entry.type === "history");
  assert.deepEqual(histories.map((entry) => entry.title_key), ["graphs.water.title", "graphs.command.title", "graphs.holding.title", "graphs.command.integral", "graphs.command.gains"]);
  const [, , , integral, gains] = histories;
  const units = JSON.parse(readFileSync(new URL("../src/data/attributes.json", import.meta.url)));
  for (const language of ["en", "fr"]) {
    const view = renderer({});
    view.language = language;
    const integralConfig = view._betterHistoryConfig(integral);
    assert.equal(integralConfig.hours, 12);
    assert.deepEqual(integralConfig.series, [{ entity: "sensor.diag", attribute: ["history", "temperature", "integral_error"], label: language === "fr" ? "Intégrale" : "Integral", unit: "°C·min", group: "integral", color: undefined, scalePreference: undefined, forced: true }]);
    const gainsConfig = view._betterHistoryConfig(gains);
    assert.equal(gainsConfig.hours, integralConfig.hours);
    assert.deepEqual(gainsConfig.series.map((entry) => [entry.attribute.join("/"), entry.label, entry.unit, entry.group]), [
      ["history/control/kp", "Kp", "1/°C", "pi_gains"],
      ["history/control/ki", "Ki", "1/(°C·min)", "pi_gains"]
    ]);
    for (const config of [integralConfig, gainsConfig]) {
      assert.equal(config.debugPerformance, false);
      assert.equal(config.showScale, true);
      for (const series of config.series) {
        assert.equal(series.entity, "sensor.diag");
        assert.equal(series.unit, units[series.attribute.join(".")]);
      }
    }
  }
});

test("integral live metric preserves zero, negative values and unavailable values in HEAT and COOL", () => {
  const metric = sectionPath("command", "live/temperature/integral_error");
  for (const mode of ["heat", "cool"]) {
    for (const [value, expected] of [[0, "0.000 °C·min"], [-12.5, "-12.500 °C·min"], [null, "--"], [undefined, "--"]]) {
      assert.equal(renderer({ temperature: { integral_error: value } }, mode)._formatSourceValue(metric), expected);
    }
  }
});

test("desktop and mobile selection retain all existing IDs and translated section labels", () => {
  const dialog = new EquinoxRegulationDialog();
  dialog.dashboard = dashboard;
  dialog.hass = renderer({ room_model: {} }).hass;
  dialog.config = { entity: "climate.test" };
  dialog.open = true;
  dialog.language = "en";
  for (const active of dashboard.sections) {
    dialog.activeSectionId = active.id;
    assert.equal(dialog._activeSectionId(), active.id);
  }
  dialog.activeSectionId = "anticipation";
  dialog._isMobile = () => false;
  assert.match(templateText(dialog._renderContent()), /Target approach/);
  dialog._isMobile = () => true;
  assert.match(templateText(dialog._renderContent()), /Target approach/);
  assert.match(templateText(dialog._renderMobileSectionMenu("anticipation")), /Model and prediction/);
  dialog.activeSectionId = "removed-id";
  assert.equal(dialog._activeSectionId(), "overview");
});

test("the room model section is offered only while the diagnostics publish the room model block", () => {
  const dialog = new EquinoxRegulationDialog();
  dialog.dashboard = dashboard;
  dialog.config = { entity: "climate.test" };
  dialog.open = true;
  dialog.language = "en";
  const ids = () => dialog._visibleSections().map((entry) => entry.id);
  const everySection = dashboard.sections.map((entry) => entry.id);
  const withoutRoomModel = everySection.filter((id) => id !== "room_model");

  // An empty published block still counts as published; an absent or null one does not.
  dialog.hass = renderer({ room_model: {} }).hass;
  assert.deepEqual(ids(), everySection);
  for (const live of [{}, { room_model: null }, undefined]) {
    dialog.hass = renderer(live).hass;
    assert.deepEqual(ids(), withoutRoomModel);
    dialog._isMobile = () => false;
    assert.doesNotMatch(templateText(dialog._renderContent()), /Room model/);
    dialog._isMobile = () => true;
    assert.doesNotMatch(templateText(dialog._renderContent()), /Room model/);
    // A user on the missing tab falls back to the first section, in the dialog and in the renderer.
    dialog.activeSectionId = "room_model";
    assert.equal(dialog._activeSectionId(), "overview");
    const view = renderer(live);
    view.activeSectionId = "room_model";
    assert.equal(view._activeSection().id, "overview");
  }

  dialog.hass = renderer({ room_model: { status: "ok" } }).hass;
  dialog._isMobile = () => false;
  assert.match(templateText(dialog._renderContent()), /Room model/);
  assert.equal(dialog._activeSectionId(), "room_model");
});

test("room holding ratios divide the corresponding models safely before percent conversion", () => {
  const ratios = [...walk(section("room_model"))].filter((item) => item.divide_by);
  assert.equal(ratios.length, 2);
  for (const mode of ["heat", "cool"]) {
    for (const [a, b, expected] of [
      [0.2, 0.001, "0.500 %/°C"], [0.25, 0, "0.000 %/°C"],
      [0, 0.001, "--"], [-0.2, 0.001, "--"], [null, 0.001, "--"],
      [undefined, 0.001, "--"], [0.2, null, "--"], [0.2, undefined, "--"],
      [Infinity, 0.001, "--"], [0.2, NaN, "--"], ["bad", 0.001, "--"],
      ["0.2", "0.001", "0.500 %/°C"]
    ]) {
      const view = renderer({ room_model: { a, b_eq: b }, model: { a, b } }, mode);
      for (const ratio of ratios) {
        assert.equal(view._formatSourceValue(ratio), expected);
        assert.match(templateText(view._renderMetric(ratio)), new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
      }
    }
  }
  const view = renderer({ room_model: { a: 0.2, b_eq: 0.001 }, model: { a: 0.1, b: 0.003 } });
  assert.deepEqual(ratios.map((item) => view._formatSourceValue(item)), ["0.500 %/°C", "3.000 %/°C"]);
  assert.equal(view._formatSourceValue({ ...ratios[0], type: "value" }), "0.500 %/°C");
});

test("all forecast horizons compare model RMSE, unchanged-temperature RMSE and checked forecasts", () => {
  const horizons = ["1h", "2h", "6h", "12h"];
  const forecast_c = { "1h": 20, "2h": 19.5, "6h": 18, "12h": 17 };
  const view = renderer({ room_model: {
    forecast_c, forecast_error_c: { "1h": 0, "2h": 0.2, "6h": 0.4, "12h": null },
    unchanged_temperature_error_c: { "1h": 0.1, "2h": 0.1, "6h": 0.8, "12h": null },
    forecast_checks: { "1h": 10, "2h": 10, "6h": 4, "12h": 0 }
  } });
  for (const language of ["en", "fr"]) {
    view.language = language;
    for (const horizon of horizons) {
      const card = nodes.find((item) => item.title_key === `groups.room.accuracy.${horizon}`);
      assert.deepEqual(card.metrics.map((item) => item.path), [
        `live/room_model/forecast_error_c/${horizon}`,
        `live/room_model/unchanged_temperature_error_c/${horizon}`,
        `live/room_model/forecast_checks/${horizon}`
      ]);
      const rendered = templateText(view._renderMetricGrid(card));
      assert.match(rendered, language === "fr" ? /Erreur du modèle/ : /Model error/);
      assert.match(rendered, language === "fr" ? /Erreur si température inchangée/ : /Unchanged-temperature error/);
      assert.match(rendered, language === "fr" ? /Prévisions vérifiées/ : /Forecasts checked/);
      assert.equal(view._formatSourceValue(sectionPath("room_model", `live/room_model/forecast_c/${horizon}`)), `${forecast_c[horizon].toFixed(2).replace(".", language === "fr" ? "," : ".")} °C`);
    }
  }
  view.language = "en";
  assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/forecast_error_c/1h")), "0.000 °C");
  assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/forecast_error_c/12h")), "--");
  assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/forecast_checks/12h")), "0");
});

test("room identification guidance handles learning, coarse sensors, unsupported valves and retained models", () => {
  const waiting = nodes.find((item) => item.text_key === "notes.room.waiting");
  const sensor = nodes.find((item) => item.text_key === "notes.room.sensor");
  const status = sectionPath("room_model", "live/room_model/status");
  const refusal = sectionPath("room_model", "live/room_model/last_refusal_reason");
  for (const [code, label] of [
    ["learning", "Learning"], ["identified", "Model with walls identified"],
    ["simple model", "Simple model without walls"],
    ["not identified: valve heaters are not supported yet", "Not identified: valve heaters are not supported yet"]
  ]) {
    const view = renderer({ room_model: { status: code, a: 0.2, b_eq: 0.001,
      last_refusal_reason: "waiting for a second series of quiet periods to confirm" } });
    assert.ok(templateText(view._renderStatus(status)).includes(label));
    assert.equal(templateText(view._renderItem(waiting)) !== "", !["identified", "simple model"].includes(code));
    assert.equal(templateText(view._renderItem(sensor)) !== "", code === "simple model");
    assert.match(templateText(view._renderStatus(refusal)), /Waiting for a second series/);
    assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/a")), "12 °C/h");
    view.language = "fr";
    if (code === "learning") {
      assert.match(templateText(view._renderItem(waiting)), /6 jours/);
      assert.match(templateText(view._renderItem(waiting)), /0,1 °C/);
      assert.match(templateText(view._renderItem(waiting)), /vanne/);
    }
    if (code === "simple model") assert.match(templateText(view._renderItem(sensor)), /0,015 °C/);
  }
  for (const code of ["recovering after an open window", "paused (SmartPI not heating or not in control)", "settling after a restart"]) {
    const view = renderer({ room_model: { tracking: code, wall_extra_power_percent: null } });
    view.language = "fr";
    assert.doesNotMatch(templateText(view._renderStatus(sectionPath("room_model", "live/room_model/tracking"))), new RegExp(code.replace(/[()]/gu, "\\$&")));
    assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/wall_extra_power_percent")), "--");
  }
});

test("feedforward has one published source with its history ribbon and the wall power view is gone", () => {
  const current = sectionPath("command", "live/feedforward/source");
  const chart = section("command").items.find((item) => item.title_key === "graphs.holding.title");
  assert.deepEqual(Object.keys(current.map), ["learned model"]);
  for (const language of ["en", "fr"]) {
    const view = renderer({ feedforward: { source: "learned model" } });
    view.language = language;
    const text = templateText(view._renderStatus(current));
    assert.doesNotMatch(text, /--/);
    assert.match(text, language === "fr" ? /Modèle appris/ : /Learned A\/B model/);
    const config = view._betterHistoryConfig(chart);
    const ribbon = config.series.find((item) => item.attribute?.join("/") === "history/feedforward/source");
    assert.equal(ribbon.group, "holding");
    assert.equal(ribbon.unit, undefined);
    assert.equal(ribbon.entity, "sensor.diag");
    const power = config.series.filter((item) => item.attribute?.join("/") === "history/power/ff_percent");
    assert.equal(power.length, 1);
    assert.ok(power.every((item) => item.group === ribbon.group && item.unit === "%"));
  }
  assert.doesNotMatch(JSON.stringify(dashboard), /feedforward\/wall_power_percent|room model \(/u);
  for (const value of [0, 12.5, -12.5, null, undefined]) {
    const view = renderer({ room_model: { wall_extra_power_percent: value } });
    const item = sectionPath("room_model", "live/room_model/wall_extra_power_percent");
    assert.equal(view._formatSourceValue(item), value == null ? "--" : `${value.toFixed(1)} %`);
  }
});

test("the room model group says it is observation only and stays neutral without the value", () => {
  const used = sectionPath("room_model", "live/room_model/used_by_regulation");
  assertPublished(used.path);
  for (const [language, label, text] of [["fr", "Utilisé par la régulation", /Non \(observation\)/], ["en", "Used by the regulation", /No \(observation only\)/]]) {
    const view = renderer({ room_model: { used_by_regulation: false } });
    view.language = language;
    assert.equal(translate(dashboard, language, used.label_key), label);
    assert.match(templateText(view._renderStatus(used)), text);
  }
  const absent = renderer({ room_model: {} });
  assert.match(templateText(absent._renderStatus(used)), /tone="?muted"?/);
});

test("absent 0.7 blocks, null scores and future enums stay unavailable or neutral", () => {
  for (const live of [undefined, {}, { room_model: null, feedforward: { source: null } }]) {
    const view = renderer(live);
    for (const id of ["room_model"]) {
      for (const item of walk(section(id))) {
        if (item.type === "value" || item.source === "diagnostic" && item.digits !== undefined) {
          assert.equal(view._formatSourceValue(item), "--", item.path);
        }
      }
    }
  }
  const view = renderer({ room_model: { status: "future_room", tracking: "future_tracking", walls: "future_walls", last_refusal_reason: "future_refusal", data_invalid_reason: "future_exclusion", quiet_periods: { reason: "future_quiet" } },
    feedforward: { source: "future_feedforward" } });
  for (const [id, paths] of [["room_model", ["status", "tracking", "walls", "last_refusal_reason", "data_invalid_reason", "quiet_periods/reason"]],
    ["command", ["source"]]]) {
    for (const path of paths) {
      const item = sectionPath(id, `live/${id === "command" ? "feedforward" : id}/${path}`);
      const text = templateText(view._renderStatus(item));
      assert.match(text, /future_/);
      assert.match(text, /tone="?muted"?/);
    }
  }
});

test("new histories show coefficients per hour and recorded forecast errors without live substitutions", () => {
  const view = renderer({});
  const parameters = section("room_model").items.find((item) => item.title_key === "graphs.room.parameters");
  const coefficients = view._betterHistoryConfig(parameters);
  assert.equal(coefficients.hours, 24);
  assert.equal(coefficients.showTimeRangeSelector, true);
  // Coefficients are published per minute and shown per hour through the series multiplier.
  assert.deepEqual(coefficients.series.map((item) => [item.attribute.join("/"), item.unit, item.multiplier]), [
    ["history/model/a", "°C/h", 60], ["history/room_model/a", "°C/h", 60],
    ["history/model/b", "h⁻¹", 60], ["history/room_model/b_eq", "h⁻¹", 60]
  ]);
  assert.ok(coefficients.series.every((item) => item.group === "room_coefficients"));
  const errors = view._betterHistoryConfig(section("room_model").items.find((item) => item.title_key === "graphs.room.errors"));
  assert.equal(errors.hours, 24);
  assert.equal(errors.showTimeRangeSelector, true);
  assert.deepEqual(errors.series.map((item) => item.attribute.join("/")), ["history/room_model/forecast_error_1h_c", "history/room_model/forecast_error_12h_c"]);
  assert.ok(errors.series.every((item) => item.unit === "°C" && item.group === "forecast_error"));
  const units = JSON.parse(readFileSync(new URL("../src/data/attributes.json", import.meta.url)));
  const perMinute = { "°C/h": "°C/min", "h⁻¹": "min⁻¹" };
  for (const config of [coefficients, errors]) {
    assert.equal(config.debugPerformance, false);
    // The attribute unit map describes raw published values; a scaled series names the scaled unit.
    for (const item of config.series) {
      assert.equal(item.multiplier === undefined ? item.unit : perMinute[item.unit], units[item.attribute.join(".")]);
    }
  }
});

test("quiet periods, data quality and the response-model pending count follow the published paths", () => {
  const live = { room_model: { quiet_periods: { reason: null, count: 4,
    last: { start: "2026-11-24 23:10", end: "2026-11-25 05:40", regulated_from: "2026-11-25 01:00" } },
    history_h: 168.4, data_invalid_reason: "window open" },
  analysis: { learning: { response_model: { pending_outliers: 2 } } } };
  const view = renderer(live);
  assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/quiet_periods/count")), "4");
  assert.equal(view._formatSourceValue(sectionPath("room_model", "live/room_model/history_h")), "168 h");
  for (const [path, expected] of [["start", "2026-11-24 23:10"], ["end", "2026-11-25 05:40"], ["regulated_from", "2026-11-25 01:00"]]) {
    assert.equal(view._formatSourceValue(sectionPath("room_model", `live/room_model/quiet_periods/last/${path}`)), expected);
  }
  const none = renderer({ room_model: { quiet_periods: { reason: null, count: 0, last: null }, history_h: null } });
  for (const path of ["last/start", "last/end", "last/regulated_from"]) {
    assert.equal(none._formatSourceValue(sectionPath("room_model", `live/room_model/quiet_periods/${path}`)), "--");
  }
  assert.equal(none._formatSourceValue(sectionPath("room_model", "live/room_model/history_h")), "--");
  for (const language of ["en", "fr"]) {
    view.language = language;
    assert.match(templateText(view._renderStatus(sectionPath("room_model", "live/room_model/data_invalid_reason"))), language === "fr" ? /Fenêtre ouverte/ : /Window open/);
    const reason = renderer({ room_model: { quiet_periods: { reason: "home position unknown: the absence of sun cannot be checked" } } });
    reason.language = language;
    assert.match(templateText(reason._renderStatus(sectionPath("room_model", "live/room_model/quiet_periods/reason"))), language === "fr" ? /Position du domicile inconnue/ : /Home position unknown/);
  }
  assert.deepEqual(sectionPath("room_model", "live/room_model/quiet_periods/reason").visible_if, { var: "diagnostic/live/room_model/quiet_periods/reason" });
  const pending = sectionPath("model", "live/analysis/learning/response_model/pending_outliers");
  assert.equal(view._formatSourceValue(pending), "2");
  assert.deepEqual(pending.visible_if, { var: "diagnostic/live/analysis/learning/response_model/pending_outliers" });
  assert.equal(translate(dashboard, "fr", "metrics.response.pending_outliers"), "Mesures en attente de confirmation");
  assert.equal(translate(dashboard, "en", "metrics.response.pending_outliers"), "Events awaiting confirmation");
});

test("the emitter lag view built on tar_learning is gone", () => {
  assert.equal(section("tar_learning"), undefined);
  assert.doesNotMatch(JSON.stringify(dashboard), /tar_learning|metrics\.emitter|notes\.emitter/u);
  assert.ok(!published.live.some((path) => path.startsWith("tar_learning")));
});

// Generic prefix_map behavior of status items, exercised on a published integral-mode path.
const prefixStatus = {
  type: "status", source: "diagnostic", path: "live/temperature/integral_mode", map: {},
  prefix_map: {
    frozen_: { label: "Frozen: {value}", tone: "muted", suffix_map: { reboot: { label: "recent restart" } } },
    pi_mode_: { label: "Integral: {value}", tone: "info", suffix_map: { "I:HOLD": { label: "held" } }, argument_map: { window_resume: { label: "resume after open window" } } },
    pending_: { label: "Confirming: {value}", tone: "info" }
  },
  fallback: { tone: "muted", icon: "mdi:help-circle-outline" },
  fallback_show_value: true
};
const prefixed = (code) => templateText(renderer({ temperature: { integral_mode: code } })._renderStatus(prefixStatus));

test("status prefix_map keeps the prefix, translates the suffix and falls back to the raw code", () => {
  assert.match(prefixed("frozen_reboot"), /Frozen: recent restart/);
  assert.match(prefixed("frozen_future_reason"), /Frozen: future_reason/);
  assert.match(prefixed("pending_2/3"), /Confirming: 2\/3/);
  assert.match(prefixed("pi_mode_I:HOLD"), /Integral: held/);
  assert.match(prefixed("pi_mode_I:HOLD(window_resume)"), /held \(resume after open window\)/);
  assert.match(prefixed("pi_mode_I:HOLD(future_source)"), /held \(future_source\)/);
  const unknown = prefixed("future_code");
  assert.match(unknown, /future_code/);
  assert.match(unknown, /tone="?muted"?/);
  assert.match(unknown, /status-pill raw/);
  assert.match(prefixed("frozen_"), /status-pill raw/);
});

test("room model refusals use the current quiet-period wording and cover the heat balance checks", () => {
  const status = sectionPath("room_model", "live/room_model/status");
  const refusal = sectionPath("room_model", "live/room_model/last_refusal_reason");
  for (const [code, english, french] of [
    ["the recorded data do not cover the quiet periods", /recorded data do not cover/, /ne couvrent pas encore les périodes calmes/],
    ["too few valid measurements in the quiet periods", /Too few valid measurements/, /Trop peu de mesures valides/],
    ["the quiet periods do not determine the model precisely enough yet", /do not determine the model/, /ne déterminent pas encore le modèle/],
    ["the model's heat loss disagrees with the measured heat balance", /heat loss disagrees/, /ne concordent pas avec le bilan thermique/],
    ["waiting for a qualified heat balance to check the model's heat loss", /qualified heat balance/, /bilan thermique qualifié/]]) {
    const view = renderer({ room_model: { last_refusal_reason: code } });
    assert.match(templateText(view._renderStatus(refusal)), english);
    assert.doesNotMatch(templateText(view._renderStatus(refusal)), /status-pill raw/);
    view.language = "fr";
    assert.match(templateText(view._renderStatus(refusal)), french);
  }
  for (const [code, english] of [["not identified: the model's heat loss disagrees with the measured heat balance", /Not identified: the model's heat loss disagrees/],
    ["not identified: the quiet periods do not determine the model precisely enough yet", /Not identified: the quiet periods/]]) {
    assert.match(templateText(renderer({ room_model: { status: code } })._renderStatus(status)), english);
  }
  // Waiting reasons keep the status at `learning`, so no `not identified` status exists for them.
  assert.ok(!Object.keys(status.map).some((key) => /recorded data|heat balance to check|second series/u.test(key)));
});

test("history charts of the command, response model, learning and hot water read the recorded series with translated labels", () => {
  const find = (id, title) => section(id).items.flatMap((item) => [item, ...(item.items ?? [])]).find((item) => item.title_key === title);
  const expected = [
    ["command", "graphs.command.title", "12h", [
      ["history/power/command_percent", "Calculated command", "%", "power"],
      ["history/power/applied_percent", "Applied command", "%", "power"],
      ["history/power/ff_percent", "Total feed-forward", "%", "power"],
      ["history/power/p_percent", "Proportional term", "%", "power"],
      ["history/power/i_percent", "Integral term", "%", "power"],
      ["history/temperature/integral_mode", "Integral mode", undefined, "power"],
      ["history/governance/regime", "Governance regime", undefined, "power"]
    ]],
    ["command", "graphs.holding.title", "12h", [
      ["history/temperature/outdoor", "Outdoor temperature", "°C", "holding"],
      ["history/power/ff_percent", "Total feed-forward", "%", "holding"],
      ["history/feedforward/source", "Holding source", undefined, "holding"]
    ]],
    ["command", "graphs.water.title", "12h", [
      ["history/water/water_temperature", "Water temperature", "°C", "water"],
      ["history/water/heat_output_factor", "Emitter output factor (1 = full output)", undefined, "water"],
      ["history/power/command_percent", "Calculated command", "%", "water_command"]
    ]],
    ["model", "graphs.model.response", "7d", [
      ["history/model/dead_time_s", "Dead time", "s", "deadtime"],
      ["history/model/response_time_constant_s", "Rest of the emitter lag (after the dead time)", "s", "deadtime"],
      ["history/model/effective_dead_time_s", "Effective dead time", "s", "deadtime"],
      ["history/control/anticipation_horizon_s", "Anticipation horizon (emitter lag in use)", "s", "deadtime"]
    ]],
    ["learning", "graphs.learning.title", "24h", [
      ["history/model/a", "A - Rate at full power", "°C/h", "coefficients"],
      ["history/model/b", "B - Thermal exchange coefficient", "h⁻¹", "coefficients"],
      ["history/learning/stage", "Learning stage", undefined, "coefficients"],
      ["history/learning/block_reason", "Learning blocked by", undefined, "coefficients"],
      ["history/learning/last_reason", "Latest reason", undefined, "coefficients"],
      ["history/calibration/state", "Calibration", undefined, "coefficients"]
    ]]
  ];
  for (const [id, title, range, series] of expected) {
    const chart = find(id, title);
    assert.ok(chart, title);
    assert.equal(chart.range, range);
    const config = renderer({})._betterHistoryConfig(chart);
    assert.deepEqual(config.series.map((item) => [item.attribute.join("/"), item.label, item.unit, item.group]), series);
    assert.ok(config.series.every((item) => item.entity === "sensor.diag"));
  }
  const view = renderer({});
  view.language = "fr";
  assert.equal(view._betterHistoryConfig(find("model", "graphs.model.response")).series[1].label, "Reste du retard de l'émetteur (après le temps mort)");
  const outdoor = view._betterHistoryConfig(find("command", "graphs.holding.title")).series[0];
  assert.equal(outdoor.scalePreference, "secondary");
  assert.equal(view._betterHistoryConfig(find("command", "graphs.water.title")).series[1].scalePreference, "secondary");
});

test("the hot water chart is shown only while the water mode is on", () => {
  const chart = section("command").items.find((item) => item.title_key === "graphs.water.title");
  const visible = (live) => renderer(live)._conditionMatches(chart.visible_if);
  assert.equal(visible(undefined), false);
  assert.equal(visible({ water: { mode: "off" } }), false);
  assert.equal(visible({ water: { mode: "with sensor" } }), true);
  assert.equal(visible({ water: { mode: "without sensor" } }), true);
});

function numberItem(extra) {
  return { type: "value", source: "diagnostic", path: "live/model/a", format: "number", ...extra };
}

function formatted(language, value, extra) {
  const view = renderer({ model: { a: value } });
  view.language = language;
  return view._formatSourceValue(numberItem(extra));
}

test("numbers use the card locale, with decimals fixed by digits and grouping from five integer digits", () => {
  assert.equal(formatted("en", 20.5, { digits: 2 }), "20.50");
  assert.equal(formatted("fr", 20.5, { digits: 2 }), "20,50");
  assert.equal(formatted("en", 20.4), "20");
  assert.equal(formatted("fr", 3973.9, { digits: 1 }), "3973,9");
  assert.equal(formatted("fr", 12350, { digits: 0 }).replace(/\s/gu, " "), "12 350");
  assert.equal(formatted("en", 12350), "12,350");
  assert.equal(formatted("en", 3974), "3974");
  assert.equal(formatted("en", 0, { digits: 2 }), "0.00");
  assert.equal(formatted("fr", -1.5, { digits: 1, unit: "°C" }), "-1,5 °C");
  for (const value of [null, undefined, "unavailable", "abc", Number.NaN]) assert.equal(formatted("en", value, { digits: 2 }), "--");
});

test("significant_digits drops trailing zeros, wins over digits and applies after the multiplier", () => {
  assert.equal(formatted("en", 0.0150912, { significant_digits: 4 }), "0.01509");
  assert.equal(formatted("fr", 0.0150912, { significant_digits: 4 }), "0,01509");
  assert.equal(formatted("en", 0.5, { significant_digits: 4 }), "0.5");
  assert.equal(formatted("en", 0, { significant_digits: 4 }), "0");
  assert.equal(formatted("en", 0.0150912, { significant_digits: 3, digits: 6 }), "0.0151");
  assert.equal(formatted("en", 0.0123, { value_multiplier: 60, significant_digits: 4 }), "0.738");
  assert.equal(formatted("fr", 0.000185, { value_multiplier: 60, significant_digits: 4, unit: "h⁻¹" }), "0,0111 h⁻¹");
  assert.equal(formatted("fr", 12345.6, { significant_digits: 4 }).replace(/\s/gu, " "), "12 350");
  assert.equal(formatted("en", 1.23456, { significant_digits: 0, digits: 1 }), "1.2");
  assert.equal(formatted("en", null, { significant_digits: 4 }), "--");
  assert.equal(formatted("en", "abc", { significant_digits: 4 }), "--");
});

test("model coefficients are shown per hour and the time constant in hours", () => {
  const grid = section("model").items.flatMap((item) => item.items ?? [item]).find((item) => item.metrics?.some((metric) => metric.path === "live/model/tau_min"));
  assert.deepEqual(grid.metrics.slice(0, 3).map((metric) => [metric.path, metric.unit]), [["live/model/a", "°C/h"], ["live/model/b", "h⁻¹"], ["live/model/tau_min", "h"]]);
  // The dead time after a start completes the same row of model values.
  assert.deepEqual(grid.metrics.slice(3).map((metric) => metric.label_key), ["metrics.deadtime_start", "metrics.deadtime_start"]);
  const [a, b, tau] = grid.metrics;
  const view = renderer({ model: { a: 0.0123, b: 0.000185, tau_min: 3973.9, tau_reliable: true } });
  assert.equal(view._formatSourceValue(a), "0.738 °C/h");
  assert.equal(view._formatSourceValue(b), "0.0111 h⁻¹");
  assert.equal(view._formatSourceValue(tau), "66.2 h");
  view.language = "fr";
  assert.equal(view._formatSourceValue(tau).replace(/\s/gu, " "), "66,2 h");
  for (const [language, label] of [["en", /Thermal time constant/], ["fr", /Constante de temps thermique/]]) {
    view.language = language;
    assert.match(templateText(view._renderMetric(tau)), label);
    assert.ok(dashboard.translations[language]["notes.model.parameters"]);
  }
});

test("the time constant is hidden unless the model reports it as reliable", () => {
  const grid = section("model").items.flatMap((item) => item.items ?? [item]).find((item) => item.metrics?.some((metric) => metric.path === "live/model/tau_min"));
  const tau = grid.metrics.find((metric) => metric.path === "live/model/tau_min");
  const shown = (live) => templateText(renderer(live)._renderMetricGrid(grid)).includes("Thermal time constant");
  assert.equal(shown({ model: { a: 0.01, b: 0.0002, tau_min: 9999, tau_reliable: false } }), false);
  assert.equal(shown({ model: { a: 0.01, b: 0.0002, tau_min: 9999 } }), false);
  assert.equal(shown({ model: { a: 0.01, b: 0.0002, tau_min: 3973.9, tau_reliable: true } }), true);
  assert.equal(renderer({ model: { tau_reliable: false } })._conditionMatches(tau.visible_if), false);
  assert.equal(renderer({ model: { tau_reliable: true } })._conditionMatches(tau.visible_if), true);
});

test("durations use localized short units and the dead time after a start is a duration", () => {
  const view = renderer({ model: { deadtime_heat_s: 534, deadtime_cool_s: 30 } });
  const item = (extra) => ({ type: "value", source: "diagnostic", path: "live/model/deadtime_heat_s", format: "duration_s", digits: 1, ...extra });
  assert.equal(view._formatSourceValue(item()), "8.9 min");
  view.language = "fr";
  assert.equal(view._formatSourceValue(item()).replace(/\s/gu, " "), "8,9 min");
  assert.equal(view._formatDuration(238300, 1, undefined, "--").replace(/\s/gu, " "), "2,8 j");
  view.language = "en";
  assert.equal(view._formatDuration(238300, 1, undefined, "--"), "2.8 days");
  assert.equal(view._formatDuration(3600 * 20.5, 1, undefined, "--"), "20.5 hr");
  assert.equal(view._formatDuration(-1, 1, undefined, "--"), "--");
  assert.equal(view._formatDuration(null, 1, undefined, "--"), "--");
  const model = section("model").items.flatMap((entry) => [...walk(entry)]);
  for (const path of ["live/model/deadtime_heat_s", "live/model/deadtime_cool_s"]) {
    const metric = model.find((entry) => entry.path === path && entry.label_key === "metrics.deadtime_start");
    assert.equal(metric.format, "duration_s");
    assert.equal(metric.unit, undefined);
  }
});

test("number formats are reused between renders", () => {
  const view = renderer({ model: { a: 1.5 } });
  const first = view._numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
  assert.equal(view._numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 }), first);
  view.language = "fr";
  assert.notEqual(view._numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 }), first);
});

test("SmartPI model values in the room model and calibration blocks are shown per hour with four significant digits", () => {
  const perHour = [];
  for (const entry of walk(dashboard.sections)) {
    if (!entry.source || !entry.path || entry.divide_by) continue;
    if (["°C/min", "min⁻¹"].includes(entry.unit)) assert.fail(`${entry.path} is still shown per minute`);
    if (["°C/h", "h⁻¹"].includes(entry.unit)) perHour.push(entry);
  }
  assert.equal(perHour.length, 12);
  for (const entry of perHour) {
    assert.equal(entry.value_multiplier, 60, entry.path);
    assert.equal(entry.significant_digits, 4, entry.path);
    assert.equal(entry.digits, undefined, entry.path);
  }
});

test("a note folds its details in a closed, translated Learn more element", () => {
  const note = { type: "section_note", text_key: "notes.model.parameters", details_key: "notes.model.response" };
  const view = renderer({});
  for (const [language, summary] of [["en", "Learn more"], ["fr", "En savoir plus"], ["de", "Mehr erfahren"]]) {
    view.language = language;
    const text = templateText(view._renderItem(note));
    assert.match(text, new RegExp(`<summary>${summary}</summary>`, "u"));
    assert.doesNotMatch(text, /<details[^>]*\bopen\b/u);
    const translationLanguage = language === "fr" ? "fr" : "en";
    assert.ok(text.includes(dashboard.translations[translationLanguage]["notes.model.parameters"]));
    assert.ok(text.includes(dashboard.translations[translationLanguage]["notes.model.response"]));
  }
  view.language = "en";
  assert.match(templateText(view._renderItem({ type: "section_note", text: "Short.", details: "Longer." })), /Short\.[\s\S]*<details[\s\S]*Longer\./u);
  assert.doesNotMatch(templateText(view._renderItem({ type: "section_note", text_key: "notes.model.parameters" })), /<details/u);
});

test("fixed-column metric grids pass their column count and tile width to the layout", () => {
  const view = renderer({});
  // Without columns the grid keeps its wrapping tiles and gets no style (Lit's `nothing`).
  assert.equal(typeof view._metricGridStyle({ type: "metric_grid", metrics: [] }), "symbol");
  assert.equal(view._metricGridStyle({ type: "metric_grid", columns: 3, metrics: [] }), "--metric-columns: 3;");
  assert.equal(view._metricGridStyle({ type: "metric_grid", columns: 4.7, min_width: 140, metrics: [] }), "--metric-columns: 4; --metric-min-width: 140px;");
  const model = section("model").items.find((item) => item.metrics?.some((metric) => metric.path === "live/model/a"));
  assert.equal(model.columns, 4);
});

test("the In short group of Overview shows the published summary and hides without it", () => {
  const group = section("overview").items.find((item) => item.title_key === "groups.overview.summary");
  assert.ok(group, "Overview has the In short group");
  assert.equal(section("overview").items.findIndex((item) => item.type !== "hero_status"), section("overview").items.indexOf(group));
  const step = sectionPath("overview", "live/summary/step");
  const activity = sectionPath("overview", "live/summary/activity");
  const waiting = sectionPath("overview", "live/summary/waiting_for");
  const gauge = group.items.find((item) => item.type === "progress");
  const summary = { step: "discovery", step_progress_percent: 40, activity: "discovery cycle", waiting_for: null };

  const view = renderer({ summary });
  assert.match(templateText(view._renderItem(group)), /In short/);
  assert.match(templateText(view._renderStatus(step)), /Discovery/);
  assert.match(templateText(view._renderStatus(activity)), /On\/off heating \(discovery\)/);
  assert.match(templateText(view._renderStatus(waiting)), /Nothing/);
  assert.match(templateText(view._renderItem(gauge)), /40%/);
  view.language = "fr";
  assert.match(templateText(view._renderItem(group)), /En bref/);
  assert.match(templateText(view._renderStatus(step)), /Découverte/);
  assert.match(templateText(view._renderStatus(waiting)), /Rien/);

  for (const [code, english, french] of [
    ["paused", /Learning paused/, /Apprentissage en pause/],
    ["waiting for water sample", /Waiting for the first water sample/, /En attente du premier relevé d'eau/],
    ["larger indoor-outdoor difference", /Colder weather/, /Un temps plus froid/],
    ["next heating stop", /The next heating stop/, /Le prochain arrêt de chauffe/]
  ]) {
    const coded = renderer({ summary: { ...summary, step: "learning", waiting_for: code } });
    assert.match(templateText(coded._renderStatus(waiting)), english, code);
    coded.language = "fr";
    assert.match(templateText(coded._renderStatus(waiting)), french, code);
  }

  const pulses = renderer({ summary: { ...summary, step_progress_percent: null } });
  assert.equal(templateText(pulses._renderItem(gauge)), "");
  const zero = renderer({ summary: { ...summary, step_progress_percent: 0 } });
  assert.match(templateText(zero._renderItem(gauge)), /0%/);
  const unknown = renderer({ summary: { ...summary, activity: "something else" } });
  assert.match(templateText(unknown._renderStatus(activity)), /something else/);
  assert.equal(templateText(renderer({ temperature: { indoor: 20 } })._renderItem(group)), "");

  for (const table of [step.map, activity.map, waiting.map]) {
    for (const entry of Object.values(table)) {
      for (const key of [entry.label_key, entry.description_key].filter(Boolean)) {
        for (const language of ["en", "fr"]) assert.ok(dashboard.translations[language][key], `${language} ${key}`);
      }
    }
  }
});
