import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { localize } from "../localize/localize";
import { translateRegulationDashboardText } from "../data/regulation-dashboard-i18n";
import {
  buildRegulationSources,
  isMissingRegulationValue,
  normalizeRegulationPath,
  readRegulationSourceValue,
  resolveRegulationDiagnosticEntity,
  type RegulationDashboardValueContext
} from "../data/regulation-dashboard-values";
import { equinoxAttributeUnits, loadEquinoxStaticAttributeUnits } from "../data/attribute-units";
import type { EquinoxCardConfig } from "../types/config";
import type { HomeAssistant } from "../types/ha";
import type { AttributeUnitMap, BetterHistoryConfig } from "@kipk/ha-better-history";
import type {
  RegulationDashboard,
  RegulationDashboardActionItem,
  RegulationDashboardCondition,
  RegulationDashboardHistoryItem,
  RegulationDashboardHistoryOptions,
  RegulationDashboardHistorySeries,
  RegulationDashboardItem,
  RegulationDashboardLabelFields,
  RegulationDashboardMetric,
  RegulationDashboardMetricGridItem,
  RegulationDashboardProgressItem,
  RegulationDashboardSection,
  RegulationDashboardSectionNoteItem,
  RegulationDashboardSource,
  RegulationDashboardStatusMapEntry,
  RegulationDashboardStatusItem,
  RegulationDashboardStatusPrefixEntry,
  RegulationDashboardTone,
  RegulationDashboardValueItem,
  RegulationDashboardValueRef
} from "../types/regulation-dashboard";
import type { EquinoxViewModel } from "../types/view-model";

const VALUE_FALLBACK = "--";
/** Group digits only from five integer digits (`3974`, `12 350`). */
const NUMBER_GROUPING = "min2";
/** The bundled TypeScript library types `useGrouping` as a boolean only; the runtime accepts `"min2"`. */
type NumberFormatOptions = Omit<Intl.NumberFormatOptions, "useGrouping"> & { useGrouping?: boolean | "min2" };
const MAX_FRACTION_DIGITS = 20;
const MAX_SIGNIFICANT_DIGITS = 21;
/** Number formats are reused across renders; keyed by locale and options. */
const NUMBER_FORMAT_CACHE = new Map<string, Intl.NumberFormat>();

const HISTORY_START_MARGIN_HOURS = 1;
const HISTORY_PANEL_HEIGHT_PX = 180;
const DESTRUCTIVE_ACTION_SERVICES = new Set([
  "vtherm_smartpi.reset_smartpi_learning",
  "vtherm_smartpi.force_smartpi_calibration",
  "vtherm_smartpi.reset_smartpi_integral"
]);

function isValidSignificantDigits(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_SIGNIFICANT_DIGITS;
}

export class EquinoxRegulationRenderer extends LitElement {
  static properties = {
    hass: { attribute: false },
    config: { attribute: false },
    viewModel: { attribute: false },
    dashboard: { attribute: false },
    activeSectionId: { attribute: "active-section-id" },
    language: {},
    _actionError: { state: true },
    _actionPending: { state: true },
    _staticAttributeUnits: { state: true }
  };

  static styles = css`
    :host {
      display: block;
      color: var(--primary-text-color);
    }

    .state {
      display: grid;
      gap: 8px;
      padding: 18px;
      border-radius: 8px;
      border: 1px solid var(--divider-color);
      color: var(--secondary-text-color);
    }

    .section {
      display: grid;
      gap: 10px;
      min-width: 0;
    }

    .section-header {
      display: grid;
      gap: 4px;
      padding-block-end: 2px;
    }

    h2,
    h3,
    p {
      margin: 0;
    }

    h2 {
      font-size: 18px;
      line-height: 1.25;
      font-weight: 650;
    }

    h3 {
      font-size: 14px;
      line-height: 1.3;
      font-weight: 650;
    }

    .summary,
    .description,
    .text,
    .missing,
    .meta {
      color: var(--secondary-text-color);
      font-size: 13px;
      line-height: 1.4;
    }

    .hero,
    .block,
    .note {
      border: 1px solid color-mix(in srgb, var(--divider-color) 78%, transparent);
      border-radius: 8px;
      background: color-mix(in srgb, var(--card-background-color, #1c1c1c) 88%, var(--primary-text-color) 4%);
    }

    .hero {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 12px;
      align-items: center;
      padding: 12px;
    }

    .hero ha-icon,
    .note ha-icon,
    .status ha-icon {
      color: var(--regulation-tone-color, var(--secondary-text-color));
    }

    .hero-content {
      display: grid;
      gap: 3px;
      min-width: 0;
    }

    .block {
      display: grid;
      gap: 6px;
      padding: 10px;
      min-width: 0;
    }

    .value-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
    }

    .label {
      min-width: 0;
      color: var(--secondary-text-color);
      font-size: 13px;
      line-height: 1.25;
    }

    .value {
      min-width: 0;
      overflow-wrap: anywhere;
      text-align: end;
      font-size: 17px;
      line-height: 1.15;
      font-weight: 650;
      color: var(--primary-text-color);
    }

    .metric-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
    }

    /*
     * At most --metric-columns tiles per row, each at least --metric-min-width wide: a narrow
     * container drops columns instead of squeezing labels into one word per line, and fewer
     * tiles than columns share the full width.
     */
    .metric-grid.grid-layout {
      --metric-gap: 8px;
      display: grid !important;
      grid-template-columns: repeat(
        auto-fit,
        minmax(
          max(
            min(100%, var(--metric-min-width, 120px)),
            calc((100% - (var(--metric-columns, 1) - 1) * var(--metric-gap)) / var(--metric-columns, 1))
          ),
          1fr
        )
      );
      gap: var(--metric-gap);
      justify-content: stretch;
      width: 100%;
    }

    /*
     * Tiles of one row share the row height: the label keeps the spare space under it so the
     * values of a row line up at the bottom instead of floating in the middle of the tile.
     */
    .metric {
      display: grid;
      grid-template-rows: 1fr auto;
      gap: 4px;
      align-content: start;
      justify-items: center;
      text-align: center;
      min-width: 0;
      box-sizing: border-box;
      flex: 1 1 128px;
      max-width: 180px;
      padding: 8px 10px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
    }

    .metric-grid.grid-layout .metric {
      flex: none !important;
      max-width: none !important;
    }

    .metric > .label {
      align-self: start;
    }

    .metric .value {
      text-align: center;
      font-size: 16px;
    }

    .status {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 10px;
      align-items: center;
    }

    .status > div {
      display: grid;
      min-width: 0;
      gap: 4px;
      justify-items: center;
      text-align: center;
    }

    .status.center {
      grid-template-columns: 1fr;
      justify-items: center;
      text-align: center;
    }

    .status-pill {
      display: inline-flex;
      width: fit-content;
      max-width: 100%;
      min-width: 0;
      box-sizing: border-box;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 4px 8px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--regulation-tone-color, var(--secondary-text-color)) 16%, transparent);
      color: var(--primary-text-color);
      font-size: 13px;
      font-weight: 600;
      line-height: 1.3;
      overflow-wrap: anywhere;
      text-align: center;
      white-space: normal;
    }

    .status-pill.raw {
      width: 100%;
    }

    .progress-line {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      color: var(--secondary-text-color);
      font-size: 11px;
    }

    .progress-track {
      height: 6px;
      overflow: hidden;
      border-radius: 999px;
      background: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
    }

    .progress-fill {
      width: var(--progress, 0%);
      height: 100%;
      border-radius: inherit;
      background: var(--regulation-tone-color, var(--primary-color));
    }

    .note {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 10px;
      align-items: start;
      padding: 8px 10px;
    }

    .note-body {
      display: grid;
      gap: 4px;
      min-width: 0;
    }

    .note-details > summary {
      width: fit-content;
      color: var(--primary-color);
      font-size: 13px;
      line-height: 1.4;
      cursor: pointer;
    }

    .note-details > summary:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: 2px;
      border-radius: 4px;
    }

    .note-details > .text {
      margin-block-start: 4px;
    }

    /*
     * Blocks keep their own height: a tall neighbour (or an opened note) never stretches the
     * other blocks of its row.
     */
    .layout-grid {
      container-type: inline-size;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--grid-min-width, 240px)), 1fr));
      align-items: start;
      gap: 10px;
    }

    /* A note explains its group: it takes a full row below the blocks it follows. */
    .layout-grid > .note {
      grid-column: 1 / -1;
    }

    .layout-grid[fixed-columns] {
      grid-template-columns: repeat(var(--grid-columns, 1), minmax(0, 1fr));
    }

    .layout-grid[fixed-items] {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
    }

    .layout-grid[fixed-items] > * {
      flex: 0 1 var(--grid-min-width, 240px);
      width: min(100%, var(--grid-min-width, 240px));
    }

    .layout-grid[fixed-items] > .note {
      flex-basis: 100%;
      width: 100%;
    }

    @container (min-width: 610px) {
      .layout-grid[center-orphan] > :last-child:nth-child(odd):not(.note) {
        grid-column: 1 / -1;
        justify-self: center;
        width: min(100%, calc((100% - 10px) / 2));
      }
    }

    .layout-section {
      display: grid;
      gap: 8px;
      min-width: 0;
    }

    .layout-section > h3 {
      padding-inline: 2px;
    }

    .text {
      white-space: pre-line;
    }

    .history-block {
      display: grid;
      gap: 10px;
      min-width: 0;
      padding: 12px;
      border: 1px solid color-mix(in srgb, var(--divider-color) 78%, transparent);
      border-radius: 8px;
      background: color-mix(in srgb, var(--card-background-color, #1c1c1c) 88%, var(--primary-text-color) 4%);
    }

    .history-chart {
      display: flex;
      width: 100%;
      min-width: 0;
      height: min(360px, 46vh);
      min-height: 260px;
      --better-history-min-height: 0px;
      --better-history-surface-overflow-y: visible;
      --better-history-surface-header-offset: 4px;
    }

    .action-block {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 8px;
      padding: 10px 6px;
    }

    .action-button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid color-mix(in srgb, var(--regulation-tone-color, var(--primary-color)) 52%, var(--divider-color));
      background: color-mix(in srgb, var(--regulation-tone-color, var(--primary-color)) 16%, transparent);
      color: var(--regulation-tone-color, var(--primary-text-color));
      cursor: pointer;
      transition: background-color 0.2s, transform 0.15s, box-shadow 0.2s;
    }

    .action-button:hover:not(:disabled) {
      background: color-mix(in srgb, var(--regulation-tone-color, var(--primary-color)) 28%, transparent);
      transform: scale(1.06);
      box-shadow: 0 0 8px color-mix(in srgb, var(--regulation-tone-color, var(--primary-color)) 30%, transparent);
    }

    .action-button:active:not(:disabled) {
      transform: scale(0.94);
    }

    .action-button:disabled {
      cursor: default;
      opacity: 0.45;
    }

    .action-button:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: 2px;
    }

    .action-button ha-icon {
      --mdc-icon-size: 22px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .action-label {
      font-size: 11px;
      font-weight: 550;
      line-height: 1.25;
      color: var(--primary-text-color);
      max-width: 100%;
      word-wrap: break-word;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    @media (max-width: 600px) {
      .layout-grid[fixed-columns] {
        grid-template-columns: minmax(0, 1fr);
      }

      .history-chart {
        height: min(320px, 42vh);
        min-height: 240px;
      }
    }

    [tone="ok"] {
      --regulation-tone-color: var(--success-color, #43a047);
    }

    [tone="info"] {
      --regulation-tone-color: var(--info-color, var(--primary-color));
    }

    [tone="warning"] {
      --regulation-tone-color: var(--warning-color, #f9a825);
    }

    [tone="danger"] {
      --regulation-tone-color: var(--error-color, #db4437);
    }

    [tone="muted"] {
      --regulation-tone-color: var(--secondary-text-color);
    }
  `;

  hass?: HomeAssistant;
  config?: EquinoxCardConfig;
  viewModel?: EquinoxViewModel;
  dashboard?: RegulationDashboard;
  activeSectionId?: string;
  language?: string;
  private _actionError?: string;
  private _actionPending?: string;
  private _staticAttributeUnits?: AttributeUnitMap;
  private _attributeUnitsLoadStarted = false;
  private readonly _historyConfigCache = new Map<string, BetterHistoryConfig>();

  connectedCallback(): void {
    super.connectedCallback();
    this._loadAttributeUnits();
  }

  private _loadAttributeUnits(): void {
    if (this._attributeUnitsLoadStarted) return;
    this._attributeUnitsLoadStarted = true;

    loadEquinoxStaticAttributeUnits().then((units) => {
      this._staticAttributeUnits = units;
      this.requestUpdate();
    });
  }

  protected render(): TemplateResult {
    if (!this.hass || !this.config || !this.dashboard) {
      return this._renderState(localize(this.language, "dialog.regulation.loading"));
    }

    const section = this._activeSection();
    if (!section) {
      return this._renderState(localize(this.language, "dialog.regulation.section_missing"));
    }

    return html`
      <section class="section" aria-labelledby="regulation-section-title">
        <div class="section-header">
          <h2 id="regulation-section-title">${this._sectionTitle(section)}</h2>
          ${this._sectionSummary(section) ? html`<p class="summary">${this._sectionSummary(section)}</p>` : nothing}
        </div>
        ${section.items.length > 0
          ? section.items.map((item) => this._renderItem(item))
          : this._renderState(localize(this.language, "dialog.regulation.empty_section"))}
      </section>
    `;
  }

  private _renderState(message: string): TemplateResult {
    return html`<div class="state" role="status">${message}</div>`;
  }

  private _activeSection(): RegulationDashboardSection | undefined {
    return (
      this.dashboard?.sections.find((section) => section.id === this.activeSectionId) ??
      this.dashboard?.sections[0]
    );
  }

  private _context(): RegulationDashboardValueContext {
    return { hass: this.hass!, config: this.config! };
  }

  private _sectionTitle(section: RegulationDashboardSection): string {
    return this._translate(section.title_key, section.title || section.id);
  }

  private _sectionSummary(section: RegulationDashboardSection): string {
    return this._translate(section.summary_key, section.summary);
  }

  private _translate(key: string | undefined, fallback?: string): string {
    return this.dashboard ? translateRegulationDashboardText(this.dashboard, this.language, key, fallback) : fallback ?? "";
  }

  private _renderItem(item: RegulationDashboardItem): TemplateResult | typeof nothing {
    if (!this._conditionMatches(item.visible_if)) {
      return nothing;
    }

    switch (item.type) {
      case "hero_status":
        return html`
          <article class="hero" tone=${item.tone ?? "info"}>
            ${item.icon ? html`<ha-icon icon=${item.icon}></ha-icon>` : html`<ha-icon icon="mdi:information-outline"></ha-icon>`}
            <div class="hero-content">
              <h3>${this._translate(item.title_key, item.title)}</h3>
              ${this._translate(item.subtitle_key, item.subtitle)
                ? html`<p class="description">${this._translate(item.subtitle_key, item.subtitle)}</p>`
                : nothing}
            </div>
          </article>
        `;
      case "value":
        return this._renderValue(item);
      case "metric_grid":
        return this._renderMetricGrid(item);
      case "status":
        return this._renderStatus(item);
      case "progress":
        return this._renderProgress(item);
      case "text":
        return html`<article class="block"><p class="text">${this._translate(item.text_key, item.text)}</p></article>`;
      case "section_note":
        return this._renderNote(item);
      case "history":
        return this._renderHistory(item);
      case "action":
        return this._renderAction(item);
      case "layout_grid":
        {
          const title = this._translate(item.title_key, item.title);
          const grid = html`
          <div
            class="layout-grid"
            ?center-orphan=${item.center_orphan === true}
            ?fixed-columns=${item.columns !== undefined}
            ?fixed-items=${item.stretch_items === false}
            style=${[
              item.min_width ? `--grid-min-width: ${item.min_width}px;` : "",
              item.columns ? `--grid-columns: ${Math.max(1, Math.floor(item.columns))};` : ""
            ].filter(Boolean).join(" ") || nothing}
          >
            ${item.items.map((subItem) => this._renderItem(subItem))}
          </div>
        `;
          return title ? html`<section class="layout-section"><h3>${title}</h3>${grid}</section>` : grid;
        }
      default:
        return nothing;
    }
  }

  /** A short note, with its optional longer explanation folded in a native, closed `<details>`. */
  private _renderNote(item: RegulationDashboardSectionNoteItem): TemplateResult {
    const details = this._translate(item.details_key, item.details);
    return html`
      <aside class="note" tone=${item.tone ?? "muted"}>
        ${item.icon ? html`<ha-icon icon=${item.icon}></ha-icon>` : html`<ha-icon icon="mdi:note-text-outline"></ha-icon>`}
        <div class="note-body">
          <p class="text">${this._translate(item.text_key, item.text)}</p>
          ${details
            ? html`
                <details class="note-details">
                  <summary>${localize(this.language, "dialog.regulation.note_details")}</summary>
                  <p class="text">${details}</p>
                </details>
              `
            : nothing}
        </div>
      </aside>
    `;
  }

  private _renderValue(item: RegulationDashboardValueItem): TemplateResult {
    const sourceMissing = this._sourceMissing(item.source);
    return html`
      <article class="block" tone=${this._toneForValue(item)}>
        <div class="value-row">
          <span class="label">${this._translate(item.label_key, item.label)}</span>
          <span class="value">${this._formatSourceValue(item)}</span>
        </div>
        ${sourceMissing ? html`<p class="missing">${localize(this.language, "dialog.regulation.source_missing")}</p>` : nothing}
      </article>
    `;
  }

  private _renderMetricGrid(item: RegulationDashboardMetricGridItem): TemplateResult | typeof nothing {
    const visibleMetrics = item.metrics.filter((metric) => this._conditionMatches(metric.visible_if));
    if (visibleMetrics.length === 0) {
      return nothing;
    }
    return html`
      <article class="block">
        ${this._translate(item.title_key, item.title) ? html`<h3>${this._translate(item.title_key, item.title)}</h3>` : nothing}
        <div class="metric-grid ${item.columns ? "grid-layout" : ""}" style=${this._metricGridStyle(item)}>
          ${visibleMetrics.map((metric) => this._renderMetric(metric))}
        </div>
      </article>
    `;
  }

  /** Column count and tile minimum width of a fixed-column metric grid, as CSS variables. */
  private _metricGridStyle(item: RegulationDashboardMetricGridItem): string | typeof nothing {
    if (!item.columns) {
      return nothing;
    }
    const columns = `--metric-columns: ${Math.max(1, Math.floor(item.columns))};`;
    return item.min_width ? `${columns} --metric-min-width: ${item.min_width}px;` : columns;
  }

  private _renderMetric(metric: RegulationDashboardMetric): TemplateResult {
    return html`
      <div class="metric" tone=${this._toneForValue(metric)}>
        <span class="label">${this._translate(metric.label_key, metric.label)}</span>
        <span class="value">${this._formatSourceValue(metric)}</span>
        ${this._sourceMissing(metric.source) ? html`<span class="meta">${localize(this.language, "dialog.regulation.source_missing")}</span>` : nothing}
      </div>
    `;
  }

  private _renderStatus(item: RegulationDashboardStatusItem): TemplateResult {
    const value = readRegulationSourceValue(this._context(), item.source, item.path);
    const valueMissing = isMissingRegulationValue(value);
    const key = valueMissing ? "" : String(value);
    const exactEntry = item.map[key];
    const prefixMatch = exactEntry ? undefined : this._prefixStatusMatch(item, value);
    const rangeEntry = exactEntry || prefixMatch ? undefined : this._rangeStatusEntry(item, value);
    const fallbackUsed = !valueMissing && !exactEntry && !prefixMatch && !rangeEntry && item.fallback !== undefined;
    const entry = valueMissing && item.fallback_show_value ? undefined : exactEntry ?? prefixMatch?.entry ?? rangeEntry ?? item.fallback;
    const tone = (valueMissing || fallbackUsed) && item.fallback_show_value ? "muted" : entry?.tone ?? "muted";
    const label = prefixMatch && entry === prefixMatch.entry
      ? prefixMatch.label
      : entry ? this._translate(entry.label_key, entry.label ?? key) : VALUE_FALLBACK;
    const displayedValue = item.show_value ? this._formatStatusValue(item, value) : "";
    const rawFallback = fallbackUsed && item.fallback_show_value === true;
    const fallbackValue = rawFallback ? this._formatRawStatusValue(value) : "";
    const valueSuffix = [displayedValue, fallbackValue].filter(Boolean).join(" · ");
    const pillLabel = rawFallback
      ? fallbackValue || VALUE_FALLBACK
      : valueSuffix && label !== VALUE_FALLBACK
        ? `${label} · ${valueSuffix}`
        : label;
    const description = rawFallback || !entry ? "" : this._translate(entry.description_key, entry.description);

    return html`
      <article class="block status ${item.align === "center" ? "center" : ""}" tone=${tone}>
        ${entry?.icon ? html`<ha-icon icon=${entry.icon}></ha-icon>` : html`<ha-icon icon="mdi:circle-medium"></ha-icon>`}
        <div>
          ${this._translate(item.label_key, item.label) ? html`<div class="label">${this._translate(item.label_key, item.label)}</div>` : nothing}
          <div class="status-pill ${rawFallback ? "raw" : ""}">${pillLabel}</div>
          ${description ? html`<p class="description">${description}</p>` : nothing}
          ${this._sourceMissing(item.source) ? html`<p class="missing">${localize(this.language, "dialog.regulation.source_missing")}</p>` : nothing}
        </div>
      </article>
    `;
  }

  private _renderProgress(item: RegulationDashboardProgressItem): TemplateResult {
    const current = this._readValueRef(item.value);
    const target = typeof item.target === "number" ? item.target : this._readValueRef(item.target);
    const currentNumber = this._asNumber(current);
    const targetNumber = this._asNumber(target);
    const percent =
      currentNumber === undefined || targetNumber === undefined || targetNumber <= 0
        ? undefined
        : Math.max(0, Math.min(100, (currentNumber / targetNumber) * 100));
    const unit = this._translate(item.unit_key, item.unit);

    return html`
      <article class="block" tone="info">
        <div class="value-row">
          <span class="label">${this._translate(item.label_key, item.label)}</span>
          <span class="value">${percent === undefined ? VALUE_FALLBACK : `${Math.round(percent)}%`}</span>
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style=${`--progress:${percent ?? 0}%`}></div>
        </div>
        <div class="progress-line">
          <span>${this._formatPrimitive(current, item.digits)}${unit ? ` ${unit}` : ""}</span>
          <span>${this._formatPrimitive(target, item.digits)}${unit ? ` ${unit}` : ""}</span>
        </div>
        ${this._sourceMissing(item.value.source) ? html`<p class="missing">${localize(this.language, "dialog.regulation.source_missing")}</p>` : nothing}
      </article>
    `;
  }

  private _renderHistory(item: RegulationDashboardHistoryItem): TemplateResult {
    const betterHistoryConfig = this._betterHistoryConfig(item);
    const options = item.options ?? {};
    const showControls = this._showHistoryControls(options);
    const toolsOpen = options.tools === true || options.range_picker === true;

    if (!betterHistoryConfig.series || betterHistoryConfig.series.length === 0) {
      return html`
        <aside class="note" tone="muted">
          <ha-icon icon="mdi:chart-line"></ha-icon>
          <p class="text">${localize(this.language, "dialog.regulation.source_missing")}</p>
        </aside>
      `;
    }

    // Each scale group gets its own panel with its legend: grow the graph beyond two panels.
    const scaleGroups = new Set(betterHistoryConfig.series.map((series) => series.group ?? series.entity)).size;
    const chartStyle = scaleGroups > 2 ? `height: ${scaleGroups * HISTORY_PANEL_HEIGHT_PX}px;` : "";

    return html`
      <article class="history-block">
        ${this._translate(item.title_key, item.title) ? html`<h3>${this._translate(item.title_key, item.title)}</h3>` : nothing}
        <equinox-better-history
          class="history-chart"
          style=${chartStyle}
          .hass=${this.hass}
          .config=${betterHistoryConfig}
          .attributeUnits=${equinoxAttributeUnits(this._staticAttributeUnits)}
          .language=${this.language}
          .showControls=${showControls}
          .toolsOpen=${toolsOpen}
          .showExportButton=${options.tools === true}
          .showImportButton=${false}
          .showLineModeButtons=${options.tools === true}
          .showTimeRangeSelector=${options.range_picker === true}
        ></equinox-better-history>
      </article>
    `;
  }

  private _renderAction(item: RegulationDashboardActionItem): TemplateResult {
    const label = this._translate(item.label_key, item.label) || item.service;
    const actionKey = this._actionKey(item);
    const locked = this._isThermostatLocked();
    const pending = this._actionPending === actionKey;
    const disabled = locked || pending || !this.hass;

    return html`
      <article class="block action-block" tone=${this._isDestructiveAction(item) ? "warning" : "info"}>
        <button
          class="action-button"
          type="button"
          ?disabled=${disabled}
          title=${label}
          aria-label=${label}
          @click=${() => this._handleActionClick(item)}
        >
          <ha-icon icon=${item.icon || "mdi:play-circle-outline"}></ha-icon>
        </button>
        <span class="action-label">${pending ? localize(this.language, "dialog.regulation.action_running") : label}</span>
        ${locked ? html`<p class="missing">${localize(this.language, "dialog.regulation.action_locked")}</p>` : nothing}
        ${this._actionError === actionKey
          ? html`<p class="missing" role="alert">${localize(this.language, "dialog.regulation.action_failed")}</p>`
          : nothing}
      </article>
    `;
  }

  private async _handleActionClick(item: RegulationDashboardActionItem): Promise<void> {
    if (!this.hass || !this.config || this._isThermostatLocked()) {
      return;
    }

    if (this._requiresConfirmation(item) && !this._confirmAction(item)) {
      return;
    }

    const service = this._parseService(item.service);
    if (!service) {
      this._actionError = this._actionKey(item);
      console.error("[equinox] Invalid regulation action service", { service: item.service });
      return;
    }

    const actionKey = this._actionKey(item);
    this._actionPending = actionKey;
    this._actionError = undefined;

    try {
      await this.hass.callService(service.domain, service.service, this._actionServiceData(item));
    } catch (error) {
      this._actionError = actionKey;
      console.error("[equinox] Regulation action failed", { action: item, error });
    } finally {
      this._actionPending = undefined;
    }
  }

  private _parseService(service: string): { domain: string; service: string } | undefined {
    const match = service.match(/^([a-z0-9_]+)\.([a-z0-9_]+)$/u);
    return match ? { domain: match[1], service: match[2] } : undefined;
  }

  private _actionServiceData(item: RegulationDashboardActionItem): Record<string, unknown> {
    return {
      ...this._resolveActionRecord(item.data),
      ...this._resolveActionRecord(item.target)
    };
  }

  private _resolveActionRecord(value: Record<string, unknown> | undefined): Record<string, unknown> {
    const resolved = this._resolveActionValue(value);
    return resolved && typeof resolved === "object" && !Array.isArray(resolved)
      ? (resolved as Record<string, unknown>)
      : {};
  }

  private _resolveActionValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((entry) => this._resolveActionValue(entry));
    }

    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, this._resolveActionValue(entry)])
      );
    }

    if (typeof value !== "string") {
      return value;
    }

    switch (value) {
      case "$climate_entity":
        return this.config?.entity;
      case "$diagnostic_entity":
        return this.config && this.hass ? resolveRegulationDiagnosticEntity(this.hass, this.config) : undefined;
      case "$power_entity":
        return this.config?.power_entity;
      case "$humidity_entity":
        return this.config?.humidity_entity;
      case "$temperature_entity":
        return this.config?.temperature_entity;
      default:
        return value;
    }
  }

  private _requiresConfirmation(item: RegulationDashboardActionItem): boolean {
    return item.confirmation?.enabled === true || this._isCustomDashboard() || this._isDestructiveAction(item);
  }

  private _confirmAction(item: RegulationDashboardActionItem): boolean {
    const title = this._translate(item.confirmation?.title_key, item.confirmation?.title)
      || localize(this.language, "dialog.regulation.confirm_action_title");
    const text = this._translate(item.confirmation?.text_key, item.confirmation?.text)
      || localize(this.language, "dialog.regulation.confirm_action_text");

    return window.confirm(`${title}\n\n${text}`);
  }

  private _isCustomDashboard(): boolean {
    return this.config?.additional_dashboards === "custom" || this.dashboard?.algorithm === "custom";
  }

  private _isDestructiveAction(item: RegulationDashboardActionItem): boolean {
    return DESTRUCTIVE_ACTION_SERVICES.has(item.service);
  }

  private _isThermostatLocked(): boolean {
    if (this.viewModel?.vt?.lock.isUserLocked === true) {
      return true;
    }

    return readRegulationSourceValue(this._context(), "climate", "lock_manager/is_locked") === true;
  }

  private _actionKey(item: RegulationDashboardActionItem): string {
    return item.id || item.service;
  }

  private _betterHistoryConfig(item: RegulationDashboardHistoryItem): BetterHistoryConfig {
    const cacheKey = this._historyConfigCacheKey(item);
    const cached = this._historyConfigCache.get(cacheKey);
    if (cached) return cached;

    const options = item.options ?? {};
    const config: BetterHistoryConfig = {
      hours: this._historyHours(item),
      showDatePicker: options.date_picker ?? false,
      showEntityPicker: options.entity_picker ?? false,
      showLegend: options.legend ?? true,
      showTooltip: options.tooltip ?? true,
      showScale: options.scales ?? true,
      showGrid: true,
      showExportButton: options.tools === true,
      showImportButton: false,
      showTimeRangeSelector: options.range_picker === true,
      showLineModeButtons: options.tools === true,
      debugPerformance: false,
      title: undefined,
      series: item.series.flatMap((series) => this._betterHistorySeries(series))
    };

    this._historyConfigCache.set(cacheKey, config);
    return config;
  }

  private _betterHistorySeries(series: RegulationDashboardHistorySeries): NonNullable<BetterHistoryConfig["series"]> {
    const entity = this._resolveHistoryEntity(series.entity);
    if (!entity) return series.fallback ? this._betterHistorySeries(series.fallback) : [];

    return [
      {
        entity,
        attribute: series.attribute ? normalizeRegulationPath(series.attribute) : undefined,
        label: this._translate(series.label_key, series.label),
        unit: this._translate(series.unit_key, series.unit) || undefined,
        group: series.scale_group,
        scalePreference: series.scale_preference,
        ...(series.value_multiplier !== undefined ? { multiplier: series.value_multiplier } : {}),
        color: series.color,
        forced: true
      }
    ];
  }

  private _resolveHistoryEntity(entity: string): string | undefined {
    switch (entity) {
      case "$climate_entity":
        return this.config?.entity || undefined;
      case "$diagnostic_entity":
        return this.config && this.hass ? resolveRegulationDiagnosticEntity(this.hass, this.config) : undefined;
      case "$power_entity":
        return this.config?.power_entity || undefined;
      case "$humidity_entity":
        return this.config?.humidity_entity || undefined;
      case "$temperature_entity":
        return this.config?.temperature_entity || undefined;
      default:
        return entity;
    }
  }

  /** Hours shown by a history graph: from its start value when available, otherwise its range. */
  private _historyHours(item: RegulationDashboardHistoryItem): number {
    const startMs = this._historyStartMs(item);
    if (startMs === undefined) return this._historyRangeHours(item.range);

    // The rolling range is recomputed every hour (see the cache key): one hour of
    // margin keeps the start inside the graph until the next recomputation.
    const hours = (Date.now() - startMs) / 3_600_000 + HISTORY_START_MARGIN_HOURS;
    const maxHours = item.max_range ? this._historyRangeHours(item.max_range) : undefined;
    return maxHours === undefined ? hours : Math.min(hours, maxHours);
  }

  private _historyStartMs(item: RegulationDashboardHistoryItem): number | undefined {
    if (!item.start) return undefined;

    const value = readRegulationSourceValue(this._context(), item.start.source, item.start.path);
    const startMs = typeof value === "string" || typeof value === "number" ? new Date(value).getTime() : Number.NaN;
    return Number.isFinite(startMs) && startMs < Date.now() ? startMs : undefined;
  }

  private _historyRangeHours(range: string | undefined): number {
    if (!range) return 24;

    const match = range.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*([hdw])$/u);
    if (!match) return 24;

    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) return 24;

    switch (match[2]) {
      case "h":
        return value;
      case "d":
        return value * 24;
      case "w":
        return value * 24 * 7;
      default:
        return 24;
    }
  }

  private _showHistoryControls(options: RegulationDashboardHistoryOptions): boolean {
    return (
      options.date_picker === true
      || options.entity_picker === true
      || options.tools === true
      || options.range_picker === true
    );
  }

  private _historyConfigCacheKey(item: RegulationDashboardHistoryItem): string {
    return JSON.stringify({
      language: this.language ?? this.hass?.locale?.language ?? "",
      climate: this.config?.entity ?? "",
      diagnostic: this.config && this.hass ? resolveRegulationDiagnosticEntity(this.hass, this.config) ?? "" : "",
      power: this.config?.power_entity ?? "",
      humidity: this.config?.humidity_entity ?? "",
      temperature: this.config?.temperature_entity ?? "",
      start: this._historyStartMs(item) ?? null,
      hour: item.start ? Math.floor(Date.now() / 3_600_000) : null,
      item
    });
  }

  private _formatSourceValue(item: RegulationDashboardValueItem | RegulationDashboardMetric): string {
    const rawValue = readRegulationSourceValue(this._context(), item.source, item.path);
    const numerator = this._asNumber(rawValue);
    const denominator = item.divide_by ? this._asNumber(this._readValueRef(item.divide_by)) : undefined;
    const value = item.divide_by
      ? numerator !== undefined && denominator !== undefined && denominator > 0 ? numerator / denominator : undefined
      : rawValue;
    const fallback = item.fallback || VALUE_FALLBACK;
    const formatted = item.format === "duration_s"
      ? this._formatDuration(value, item.digits, item.value_multiplier, fallback)
      : item.format === "datetime"
        ? this._formatDateTime(value, fallback)
        : this._formatPrimitive(
          value,
          item.digits,
          fallback,
          item.value_multiplier,
          item.format === "number",
          item.significant_digits
        );
    const unit = this._translate(item.unit_key, item.unit);
    const formatProvidesUnit = item.format === "duration_s" || item.format === "datetime";
    return formatted === fallback || !unit || formatProvidesUnit ? formatted : `${formatted} ${unit}`;
  }

  private _formatPrimitive(
    value: unknown,
    digits?: number,
    fallback = VALUE_FALLBACK,
    multiplier?: number,
    requireNumber = false,
    significantDigits?: number
  ): string {
    if (isMissingRegulationValue(value)) {
      return fallback || VALUE_FALLBACK;
    }

    if (typeof value === "number" || requireNumber || multiplier !== undefined) {
      const valueNumber = this._asNumber(value);
      if (valueNumber !== undefined) {
        const multiplied = valueNumber * (multiplier ?? 1);
        return Number.isFinite(multiplied)
          ? this._formatNumber(multiplied, digits, significantDigits)
          : fallback || VALUE_FALLBACK;
      }
      if (typeof value === "number" || requireNumber) {
        return fallback || VALUE_FALLBACK;
      }
    }

    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }

    return String(value);
  }

  /**
   * Format a finite number in the card locale. `significantDigits` (a valid count) wins over
   * `digits`; it drops trailing zeros. `digits` fixes the number of decimals. Grouping starts at five
   * integer digits so four-digit values stay compact.
   */
  private _formatNumber(amount: number, digits?: number, significantDigits?: number): string {
    const options: NumberFormatOptions = { useGrouping: NUMBER_GROUPING };
    if (significantDigits !== undefined && isValidSignificantDigits(significantDigits)) {
      options.maximumSignificantDigits = significantDigits;
    } else {
      const decimals = Math.max(0, Math.min(MAX_FRACTION_DIGITS, Math.trunc(digits ?? 0)));
      options.minimumFractionDigits = decimals;
      options.maximumFractionDigits = decimals;
    }
    return this._numberFormat(options).format(amount);
  }

  /** Cached `Intl.NumberFormat` for the card locale; an unsupported locale falls back to the default one. */
  private _numberFormat(options: NumberFormatOptions): Intl.NumberFormat {
    const locale = this._formatLocale();
    const key = `${locale ?? ""}|${JSON.stringify(options)}`;
    const cached = NUMBER_FORMAT_CACHE.get(key);
    if (cached) {
      return cached;
    }
    let format: Intl.NumberFormat;
    try {
      format = new Intl.NumberFormat(locale, options as Intl.NumberFormatOptions);
    } catch {
      format = new Intl.NumberFormat(undefined, options as Intl.NumberFormatOptions);
    }
    NUMBER_FORMAT_CACHE.set(key, format);
    return format;
  }

  private _formatStatusValue(item: RegulationDashboardStatusItem, value: unknown): string {
    const valueNumber = this._asNumber(value);
    if (valueNumber === undefined) {
      return "";
    }

    const multiplier = item.value_multiplier ?? 1;
    const unit = this._translate(item.value_unit_key, item.value_unit);
    const formatted = this._formatPrimitive(valueNumber, item.value_digits, VALUE_FALLBACK, multiplier, true);
    return unit ? `${formatted} ${unit}` : formatted;
  }

  private _formatRawStatusValue(value: unknown): string {
    if (isMissingRegulationValue(value)) {
      return "";
    }
    if (typeof value === "string" || typeof value === "boolean") {
      return String(value);
    }
    return this._formatPrimitive(value);
  }

  private _formatDuration(
    value: unknown,
    digits: number | undefined,
    multiplier: number | undefined,
    fallback: string
  ): string {
    const valueNumber = this._asNumber(value);
    const seconds = valueNumber === undefined ? undefined : valueNumber * (multiplier ?? 1);
    if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
      return fallback;
    }

    const [amount, unit]: [number, Intl.NumberFormatOptions["unit"]] = seconds >= 86400
      ? [seconds / 86400, "day"]
      : seconds >= 3600
        ? [seconds / 3600, "hour"]
        : seconds >= 60
          ? [seconds / 60, "minute"]
          : [seconds, "second"];

    try {
      return this._numberFormat({
        style: "unit",
        unit,
        unitDisplay: "short",
        useGrouping: NUMBER_GROUPING,
        maximumFractionDigits: Math.max(0, digits ?? 1)
      }).format(amount);
    } catch {
      return fallback;
    }
  }

  private _formatDateTime(value: unknown, fallback: string): string {
    if (typeof value !== "string") {
      return fallback;
    }

    const isoValue = value.trim();
    const isoMatch = isoValue.match(
      /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/u
    );
    if (!isoMatch) {
      return fallback;
    }

    const [, yearText, monthText, dayText, hourText, minuteText, secondText] = isoMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText ?? 0);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (
      month < 1
      || month > 12
      || day < 1
      || day > daysInMonth[month - 1]
      || hour > 23
      || minute > 59
      || second > 59
    ) {
      return fallback;
    }

    const date = new Date(isoValue);
    if (!Number.isFinite(date.getTime())) {
      return fallback;
    }

    const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/u.test(isoValue);
    const timeZone = hasOffset ? this.hass?.config?.time_zone : undefined;
    try {
      return new Intl.DateTimeFormat(this._formatLocale(), {
        dateStyle: "short",
        timeStyle: "short",
        ...(timeZone ? { timeZone } : {})
      }).format(date);
    } catch {
      return fallback;
    }
  }

  private _formatLocale(): string | undefined {
    return this.language || this.hass?.locale?.language || this.hass?.language;
  }

  /**
   * Resolve a generated code made of a known prefix and a variable suffix, for example
   * `frozen_reboot` or `pi_mode_I:HOLD(window_resume)`. The longest matching prefix wins; the suffix
   * is translated through `suffix_map` (exact, then `KIND(argument)` with `argument_map`) and shown
   * raw when it has no label. The prefix label places it at `{value}`.
   */
  private _prefixStatusMatch(
    item: RegulationDashboardStatusItem,
    value: unknown
  ): { entry: RegulationDashboardStatusPrefixEntry; label: string } | undefined {
    if (typeof value !== "string" || !item.prefix_map) {
      return undefined;
    }
    const prefix = Object.keys(item.prefix_map)
      .filter((candidate) => candidate !== "" && value.startsWith(candidate) && value.length > candidate.length)
      .sort((left, right) => right.length - left.length)[0];
    if (prefix === undefined) {
      return undefined;
    }
    const entry = item.prefix_map[prefix];
    const suffix = this._translatePrefixSuffix(entry, value.slice(prefix.length));
    const template = this._translate(entry.label_key, entry.label ?? prefix);
    return { entry, label: template.includes("{value}") ? template.replace("{value}", suffix) : `${template} (${suffix})` };
  }

  private _translatePrefixSuffix(entry: RegulationDashboardStatusPrefixEntry, suffix: string): string {
    const labelOf = (fields: RegulationDashboardLabelFields | undefined, raw: string): string =>
      fields ? this._translate(fields.label_key, fields.label ?? raw) : raw;
    const exact = entry.suffix_map?.[suffix];
    if (exact) {
      return labelOf(exact, suffix);
    }
    const call = /^(.+?)\((.*)\)$/u.exec(suffix);
    const head = call ? entry.suffix_map?.[call[1]] : undefined;
    if (call && head) {
      return `${labelOf(head, call[1])} (${labelOf(entry.argument_map?.[call[2]], call[2])})`;
    }
    return suffix;
  }

  private _rangeStatusEntry(item: RegulationDashboardStatusItem, value: unknown): RegulationDashboardStatusMapEntry | undefined {
    const valueNumber = this._asNumber(value);
    if (valueNumber === undefined) {
      return undefined;
    }

    return item.ranges?.find((entry) => {
      const minMatches = entry.min === undefined || valueNumber >= entry.min;
      const maxMatches = entry.max === undefined || valueNumber <= entry.max;
      return minMatches && maxMatches;
    });
  }

  private _toneForValue(item: RegulationDashboardValueItem | RegulationDashboardMetric): RegulationDashboardTone {
    const value = readRegulationSourceValue(this._context(), item.source, item.path);
    const tone = item.tone_map?.[String(value)];
    return tone ?? "muted";
  }

  private _readValueRef(ref: RegulationDashboardValueRef): unknown {
    return readRegulationSourceValue(this._context(), ref.source, ref.path);
  }

  private _asNumber(value: unknown): number | undefined {
    if (typeof value === "number") {
      return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value !== "string" || value.trim() === "") {
      return undefined;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private _sourceMissing(source: RegulationDashboardSource): boolean {
    if (!this.hass || !this.config) {
      return true;
    }

    return buildRegulationSources(this.hass, this.config)[source] === undefined;
  }

  private _conditionMatches(condition: RegulationDashboardCondition | undefined): boolean {
    if (!condition) {
      return true;
    }

    return this._truthy(this._evaluateCondition(condition));
  }

  private _evaluateCondition(expression: unknown): unknown {
    if (Array.isArray(expression)) {
      return expression.map((entry) => this._evaluateCondition(entry));
    }

    if (!expression || typeof expression !== "object") {
      return expression;
    }

    const record = expression as Record<string, unknown>;
    if ("var" in record) {
      return this._readConditionVariable(record.var);
    }

    if ("!" in record) {
      return !this._truthy(this._evaluateCondition(record["!"]));
    }

    if ("lower" in record) {
      const value = this._evaluateCondition(record.lower);
      return typeof value === "string" ? value.toLowerCase() : value;
    }

    if ("and" in record) {
      const values = Array.isArray(record.and) ? record.and : [record.and];
      return values.every((value) => this._truthy(this._evaluateCondition(value)));
    }

    if ("or" in record) {
      const values = Array.isArray(record.or) ? record.or : [record.or];
      return values.some((value) => this._truthy(this._evaluateCondition(value)));
    }

    for (const operator of ["==", "!=", ">", ">=", "<", "<="] as const) {
      if (operator in record) {
        const operands = Array.isArray(record[operator]) ? record[operator] : [];
        const left = this._evaluateCondition(operands[0]);
        const right = this._evaluateCondition(operands[1]);
        return this._compareCondition(operator, left, right);
      }
    }

    return true;
  }

  private _readConditionVariable(value: unknown): unknown {
    if (typeof value !== "string") {
      return undefined;
    }

    const path = normalizeRegulationPath(value);
    const source = path[0] as RegulationDashboardSource | undefined;
    if (!source || !["climate", "diagnostic", "power", "humidity", "temperature", "config"].includes(source)) {
      return undefined;
    }

    return readRegulationSourceValue(this._context(), source, path.slice(1));
  }

  private _compareCondition(operator: string, left: unknown, right: unknown): boolean {
    switch (operator) {
      case "==":
        return left === right;
      case "!=":
        return left !== right;
      case ">":
        return Number(left) > Number(right);
      case ">=":
        return Number(left) >= Number(right);
      case "<":
        return Number(left) < Number(right);
      case "<=":
        return Number(left) <= Number(right);
      default:
        return false;
    }
  }

  private _truthy(value: unknown): boolean {
    return value !== false && value !== undefined && value !== null && value !== "" && value !== 0;
  }
}

if (!customElements.get("eq-regulation-renderer")) {
  customElements.define("eq-regulation-renderer", EquinoxRegulationRenderer);
}

declare global {
  interface HTMLElementTagNameMap {
    "eq-regulation-renderer": EquinoxRegulationRenderer;
  }
}
