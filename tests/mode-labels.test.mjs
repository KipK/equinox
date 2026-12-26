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

const { EquinoxMainCard } = await import("../src/components/eq-main-card.ts");
const { EquinoxCardEditor } = await import("../src/equinox-card-editor.ts");
const { normalizeEquinoxConfig } = await import("../src/data/config.ts");
const { buildEquinoxViewModel } = await import("../src/data/climate-state.ts");
const { getTranslations, SUPPORTED_LANGUAGES } = await import("../src/localize/loader.ts");

const LAYOUTS = ["classic", "compact", "thin"];

const attributes = {
  hvac_modes: ["off", "heat", "cool"],
  preset_modes: ["none", "eco", "comfort", "custom_sweep"],
  preset_mode: "comfort",
  fan_modes: ["auto", "low"],
  fan_mode: "low",
  swing_modes: ["off", "vertical"],
  swing_mode: "vertical",
  temperature: 20,
  current_temperature: 19
};

function card(options = {}, overrides = {}, state = "heat") {
  const config = normalizeEquinoxConfig({ entity: "climate.test", ...options });
  const entity = { entity_id: "climate.test", state, attributes: { ...attributes, ...overrides } };
  const result = new EquinoxMainCard();
  result.config = config;
  result.hass = { states: { "climate.test": entity }, locale: { language: "en" } };
  result.viewModel = buildEquinoxViewModel(config, result.hass, entity);
  return result;
}

// Flattens a Lit template, with its nested templates and values, into text.
function templateText(value) {
  if (Array.isArray(value)) return value.map(templateText).join("");
  if (value?.strings) return value.strings.map((part, index) => part + (index < value.values.length ? templateText(value.values[index]) : "")).join("");
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

const selectors = (view) => {
  switch (view.config.display_mode) {
    case "compact":
      return templateText(view._renderCompactSelectors());
    case "thin":
      return templateText(view._renderThinControlRow());
    default:
      return templateText([view._renderHvacModes(), view._renderPresets()]);
  }
};
const names = (view) => [...selectors(view).matchAll(/<span class="mode-label" aria-hidden="true">([^<]*)<\/span>/gu)].map(([, name]) => name);

// Accessible names given to the buttons, in the order of the visible names.
function accessibleNames(value) {
  if (Array.isArray(value)) return value.flatMap(accessibleNames);
  if (!value?.strings) return [];
  return value.values.flatMap((entry, index) => (value.strings[index].endsWith(".label=") ? [entry] : accessibleNames(entry)));
}
const accessible = (view) => {
  switch (view.config.display_mode) {
    case "compact":
      return accessibleNames(view._renderCompactSelectors());
    case "thin":
      return accessibleNames(view._renderThinControlRow());
    default:
      return accessibleNames([view._renderHvacModes(), view._renderPresets()]);
  }
};

test("mode names are off by default and need an explicit boolean", () => {
  assert.equal(normalizeEquinoxConfig({ entity: "climate.test" }).show_mode_labels, false);
  for (const display_mode of LAYOUTS) {
    const reference = selectors(card({ display_mode }));
    assert.ok(reference.includes('class="btn-icon"'));
    for (const show_mode_labels of [undefined, false, "true", 1, null]) {
      assert.equal(selectors(card({ display_mode, show_mode_labels })), reference, `${display_mode} ${show_mode_labels}`);
    }
    assert.ok(!reference.includes("mode-label"));
    assert.ok(!reference.includes("mode-content"));
  }
});

test("classic names every visible mode, compact and thin name the current values", () => {
  const show_mode_labels = true;
  assert.deepEqual(names(card({ display_mode: "classic", show_mode_labels })), ["Heat", "Cool", "Off", "Eco", "Comfort", "custom_sweep"]);
  assert.deepEqual(names(card({ display_mode: "compact", show_mode_labels })), ["Heat", "Comfort", "Low", "Vertical"]);
  assert.deepEqual(names(card({ display_mode: "thin", show_mode_labels })), ["Heat", "Comfort", "Low", "Vertical"]);
});

test("the accessible name of a button is its full visible name, available or not", () => {
  for (const display_mode of LAYOUTS) {
    for (const state of ["heat", "unavailable"]) {
      const view = card({ display_mode, show_mode_labels: true }, {}, state);
      assert.ok(names(view).length > 0);
      assert.deepEqual(accessible(view), names(view), `${display_mode} ${state}`);
    }
  }
});

test("only named cards carry the attribute that scopes the label styles", () => {
  const scoped = (options) => {
    const template = card(options).render();
    return template.values.find((value, index) => template.strings[index].endsWith("?mode-labels="));
  };
  for (const display_mode of LAYOUTS) {
    assert.equal(scoped({ display_mode, show_mode_labels: true }), true);
    assert.equal(scoped({ display_mode }), false);
  }
});

test("the fan mode of the auto-fan plugin is named like any other fan mode", () => {
  const plugin = { configuration: { type: "over_climate" }, auto_fan: { enabled: true, selected_fan_mode: "low" } };
  const mode_customizations = { fan: { low: { label: "Quiet" } } };
  for (const display_mode of ["compact", "thin"]) {
    assert.equal(names(card({ display_mode, show_mode_labels: true }, plugin))[2], "Low");
    assert.equal(names(card({ display_mode, show_mode_labels: true, mode_customizations }, plugin))[2], "Quiet");
    assert.equal(accessible(card({ display_mode, mode_customizations }, plugin))[2], "low");
  }
});

test("mode names follow customized labels and hidden modes", () => {
  const options = {
    show_mode_labels: true,
    hidden_hvac_modes: ["cool"],
    mode_customizations: { preset: { comfort: { label: "Cozy" }, eco: { hidden: true } }, fan: { low: { label: "Quiet" } } }
  };
  assert.deepEqual(names(card({ display_mode: "classic", ...options })), ["Heat", "Off", "Cozy", "custom_sweep"]);
  assert.deepEqual(names(card({ display_mode: "compact", ...options })), ["Heat", "Cozy", "Quiet", "Vertical"]);
  assert.deepEqual(names(card({ display_mode: "thin", show_fan_mode: false, show_swing_mode: false, ...options })), ["Heat", "Cozy"]);
});

test("compact and thin show the no-preset text when no preset is active", () => {
  for (const display_mode of ["compact", "thin"]) {
    assert.equal(names(card({ display_mode, show_mode_labels: true }, { preset_mode: "none" }))[1], getTranslations("en").main.preset.none);
  }
});

test("classic keeps naming its HVAC choices while the thermostat is unavailable", () => {
  const view = card({ show_mode_labels: true, show_preset_mode: false }, {}, "unavailable");
  assert.deepEqual(names(view), ["Heat", "Cool", "Off"]);
});

test("the thin auto start/stop button keeps its icon-only content", () => {
  const view = card({ display_mode: "thin", show_mode_labels: true, show_fan_mode: false, show_swing_mode: false });
  const plain = card({ display_mode: "thin" });
  assert.equal(templateText(view._renderThinAutoStartStopButton()), templateText(plain._renderThinAutoStartStopButton()));
});

test("short named rows fill the card except beside vertical state icons", () => {
  const twoModes = { hvac_modes: ["off", "heat"] };
  const row = (options) => templateText(card({ show_preset_mode: false, ...options }, twoModes)._renderHvacModes());
  assert.ok(row({}).includes("width: calc("));
  assert.ok(!row({ show_mode_labels: true }).includes("width: calc("));
  assert.ok(row({ show_mode_labels: true, state_icons_layout: "vertical" }).includes("width: calc("));
});

test("the editor offers the switch in every layout and keeps its value across layouts", () => {
  const editor = new EquinoxCardEditor();
  const emitted = [];
  editor.dispatchEvent = (event) => emitted.push(event.detail.config);
  editor.setConfig({ entity: "climate.test", show_mode_labels: true });
  for (const display_mode of LAYOUTS) {
    editor._valueChanged({ detail: { value: { display_mode } } });
    assert.ok(editor._elementsSchema().some((field) => field.name === "show_mode_labels" && field.selector.boolean));
    assert.equal(emitted.at(-1).show_mode_labels, true);
  }
  editor._valueChanged({ detail: { value: { show_mode_labels: false } } });
  assert.equal(emitted.at(-1).show_mode_labels, false);
});

test("the editor switch is translated in every language", () => {
  for (const language of SUPPORTED_LANGUAGES) {
    assert.ok(getTranslations(language).editor.show_mode_labels, language);
  }
});
