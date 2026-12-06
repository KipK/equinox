export type RegulationDashboardKind = "regulation-dashboard";
export type RegulationDashboardSource = "climate" | "diagnostic" | "power" | "humidity" | "temperature" | "config";
export type RegulationDashboardTone = "ok" | "info" | "warning" | "danger" | "muted";
export type RegulationDashboardPath = string;
export type RegulationDashboardValueFormat = "number" | "duration_s" | "datetime";
export type RegulationDashboardTranslations = Record<string, Record<string, string>>;
export type RegulationDashboardCondition = Record<string, unknown>;

export interface RegulationDashboard {
  schema_version: 1;
  kind: RegulationDashboardKind;
  algorithm?: string;
  title?: string;
  title_key?: string;
  translations?: RegulationDashboardTranslations;
  sections: RegulationDashboardSection[];
}

export interface RegulationDashboardSection {
  id: string;
  title?: string;
  title_key?: string;
  icon?: string;
  summary?: string;
  summary_key?: string;
  visible_if?: RegulationDashboardCondition;
  items: RegulationDashboardItem[];
}

export type RegulationDashboardItem =
  | RegulationDashboardHeroStatusItem
  | RegulationDashboardValueItem
  | RegulationDashboardMetricGridItem
  | RegulationDashboardStatusItem
  | RegulationDashboardProgressItem
  | RegulationDashboardTextItem
  | RegulationDashboardSectionNoteItem
  | RegulationDashboardHistoryItem
  | RegulationDashboardActionItem
  | RegulationDashboardLayoutGridItem;

export interface RegulationDashboardBaseItem {
  type: RegulationDashboardItemType;
  id?: string;
  visible_if?: RegulationDashboardCondition;
}

export type RegulationDashboardItemType =
  | "hero_status"
  | "value"
  | "metric_grid"
  | "status"
  | "progress"
  | "text"
  | "section_note"
  | "history"
  | "action"
  | "layout_grid";

export interface RegulationDashboardLabelFields {
  label?: string;
  label_key?: string;
}

export interface RegulationDashboardTextFields {
  title?: string;
  title_key?: string;
  subtitle?: string;
  subtitle_key?: string;
  description?: string;
  description_key?: string;
}

export interface RegulationDashboardValueRef {
  source: RegulationDashboardSource;
  path?: RegulationDashboardPath;
}

export interface RegulationDashboardHeroStatusItem extends RegulationDashboardBaseItem, RegulationDashboardTextFields {
  type: "hero_status";
  icon?: string;
  tone?: RegulationDashboardTone;
}

export interface RegulationDashboardValueItem extends RegulationDashboardBaseItem, RegulationDashboardLabelFields {
  type: "value";
  source: RegulationDashboardSource;
  path?: RegulationDashboardPath;
  unit?: string;
  unit_key?: string;
  digits?: number;
  significant_digits?: number;
  value_multiplier?: number;
  divide_by?: RegulationDashboardValueRef;
  format?: RegulationDashboardValueFormat;
  fallback?: string;
  tone_map?: RegulationDashboardToneMap;
  transform?: RegulationDashboardCondition;
}

export interface RegulationDashboardMetricGridItem extends RegulationDashboardBaseItem {
  type: "metric_grid";
  title?: string;
  title_key?: string;
  metrics: RegulationDashboardMetric[];
  /** Maximum tiles per row; a narrow container shows fewer so each tile keeps `min_width`. */
  columns?: number;
  /** Minimum tile width in pixels for a grid with `columns`. */
  min_width?: number;
}

export interface RegulationDashboardMetric extends RegulationDashboardLabelFields {
  source: RegulationDashboardSource;
  path?: RegulationDashboardPath;
  unit?: string;
  unit_key?: string;
  digits?: number;
  significant_digits?: number;
  value_multiplier?: number;
  divide_by?: RegulationDashboardValueRef;
  format?: RegulationDashboardValueFormat;
  fallback?: string;
  icon?: string;
  tone_map?: RegulationDashboardToneMap;
  visible_if?: RegulationDashboardCondition;
}

export interface RegulationDashboardStatusItem extends RegulationDashboardBaseItem, RegulationDashboardLabelFields {
  type: "status";
  source: RegulationDashboardSource;
  path?: RegulationDashboardPath;
  map: Record<string, RegulationDashboardStatusMapEntry>;
  prefix_map?: Record<string, RegulationDashboardStatusPrefixEntry>;
  ranges?: RegulationDashboardStatusRangeEntry[];
  fallback?: RegulationDashboardStatusMapEntry;
  fallback_show_value?: boolean;
  align?: "start" | "center";
  show_value?: boolean;
  value_multiplier?: number;
  value_unit?: string;
  value_unit_key?: string;
  value_digits?: number;
}

export interface RegulationDashboardStatusMapEntry extends RegulationDashboardLabelFields {
  tone?: RegulationDashboardTone;
  icon?: string;
  description?: string;
  description_key?: string;
}

export interface RegulationDashboardStatusPrefixEntry extends RegulationDashboardStatusMapEntry {
  suffix_map?: Record<string, RegulationDashboardLabelFields>;
  argument_map?: Record<string, RegulationDashboardLabelFields>;
}

export interface RegulationDashboardStatusRangeEntry extends RegulationDashboardStatusMapEntry {
  min?: number;
  max?: number;
}

export interface RegulationDashboardProgressItem extends RegulationDashboardBaseItem, RegulationDashboardLabelFields {
  type: "progress";
  value: RegulationDashboardValueRef;
  target: RegulationDashboardValueRef | number;
  unit?: string;
  unit_key?: string;
  digits?: number;
}

export interface RegulationDashboardTextItem extends RegulationDashboardBaseItem {
  type: "text";
  text?: string;
  text_key?: string;
}

export interface RegulationDashboardSectionNoteItem extends RegulationDashboardBaseItem {
  type: "section_note";
  text?: string;
  text_key?: string;
  /** Longer explanation shown in a collapsed "Learn more" element under the text. */
  details?: string;
  details_key?: string;
  tone?: RegulationDashboardTone;
  icon?: string;
}

export interface RegulationDashboardHistoryItem extends RegulationDashboardBaseItem {
  type: "history";
  title?: string;
  title_key?: string;
  range?: string;
  start?: RegulationDashboardValueRef;
  max_range?: string;
  series: RegulationDashboardHistorySeries[];
  options?: RegulationDashboardHistoryOptions;
}

export interface RegulationDashboardHistorySeries extends RegulationDashboardLabelFields {
  entity: RegulationDashboardEntityToken | string;
  attribute?: RegulationDashboardPath;
  unit?: string;
  unit_key?: string;
  scale_group?: string;
  scale_preference?: "auto" | "primary" | "secondary";
  /** Factor applied to every numeric value of the series by the history library, for example 60 for per minute to per hour. */
  value_multiplier?: number;
  color?: string;
  fallback?: RegulationDashboardHistorySeries;
}

export type RegulationDashboardEntityToken =
  | "$climate_entity"
  | "$diagnostic_entity"
  | "$power_entity"
  | "$humidity_entity"
  | "$temperature_entity";

export interface RegulationDashboardHistoryOptions {
  tooltip?: boolean;
  legend?: boolean;
  scales?: boolean;
  tools?: boolean;
  date_picker?: boolean;
  entity_picker?: boolean;
  range_picker?: boolean;
}

export interface RegulationDashboardActionItem extends RegulationDashboardBaseItem, RegulationDashboardLabelFields {
  type: "action";
  icon?: string;
  service: string;
  target?: Record<string, unknown>;
  data?: Record<string, unknown>;
  confirmation?: RegulationDashboardActionConfirmation;
}

export interface RegulationDashboardActionConfirmation {
  enabled?: boolean;
  title?: string;
  title_key?: string;
  text?: string;
  text_key?: string;
}

export interface RegulationDashboardLayoutGridItem extends RegulationDashboardBaseItem, RegulationDashboardTextFields {
  type: "layout_grid";
  min_width?: number;
  columns?: number;
  stretch_items?: boolean;
  center_orphan?: boolean;
  items: RegulationDashboardItem[];
}

export type RegulationDashboardToneMap = Record<string, RegulationDashboardTone>;
