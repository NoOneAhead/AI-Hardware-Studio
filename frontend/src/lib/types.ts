export interface User {
  id: string
  email: string
  username: string
  display_name: string
  role: string
  created_at: string
}

export type ProviderType =
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'siliconflow'
  | 'ollama'
  | 'openai_compatible'

export interface ProviderPreset {
  label: string
  tagline: string
  base_url: string
  supports_oauth: boolean
  requires_key: boolean
  wire: 'openai' | 'anthropic' | 'gemini'
  recommended_models: string[]
}

export interface ProviderConfig {
  id: string
  name: string
  provider_type: ProviderType
  auth_mode: 'api_key' | 'oauth_pkce' | 'none'
  base_url: string
  api_key_hint: string
  has_api_key: boolean
  default_model: string
  extra: Record<string, unknown>
  is_default: boolean
  is_enabled: boolean
  last_tested_at: string | null
  last_status: string | null
  last_latency_ms: number | null
  created_at: string
  updated_at: string
}

export interface RoleRouteMap {
  [role: string]: {
    provider_id: string | null
    model_override: string
  }
}

export interface BenchmarkTemplate {
  id: string
  name: string
  short_name: string
  badge: string
  board_type: string
  summary: string
  highlights: string[]
}

export interface HomologyInfo {
  status: 'locked' | 'drift' | 'partial' | 'unbuilt'
  design_sha256: string
  schematic_sha256: string
  mcad_sha256: string
  mcad_contract_sha256: string
  fw_sha256: string
  fw_schematic_sha256: string
  fw_contract_sha256: string
  header_sha256: string
  eda_present: boolean
  mcad_matches: boolean
  fw_matches: boolean
}

export interface MechanicalBomItem {
  part_name: string
  category: string
  spec: string
  material: string
  quantity: number
  unit_mass_g: number
  total_mass_g: number
}

export interface McadProcessSummary {
  process: string
  material: string
  dfm_passed: boolean | null
  assembly_passed: boolean | null
  interference_mm3: number | null
  step_interference_mm3: number | null
  coaxiality_max_mm: number | null
  dfa_passed: boolean | null
  dfa_mode: string | null
  overmold_blocked: number | null
  has_drawing_svg: boolean
  has_drawing_dxf: boolean
  has_light_pipes: boolean
  hardware_passed?: boolean | null
  total_parts_count?: number | null
  hardware_parts_count?: number | null
  total_mass_g?: number | null
  bom_items?: MechanicalBomItem[]
}

export interface ProjectTelemetry {
  homology: HomologyInfo
  engineering_honesty: {
    status: string
    measured: boolean
    qualified: boolean
    production: boolean
  }
  eda: {
    has_design: boolean
    has_request: boolean
    width_mm: number | null
    height_mm: number | null
    layers: number | null
    part_count: number
    route_count: number
    l4_status: string | null
    l4_fail_count: number | null
    l4_unknown_mpns: number | null
    l4_checks: Record<string, string>
    bom_count: number
    bom_rows: Record<string, string>[]
  }
  mcad: {
    has_contract: boolean
    port_count: number
    mount_hole_count: number
    processes: McadProcessSummary[]
  }
  fw: {
    has_contract: boolean
    mcu_part: string | null
    mcu_arch: string | null
    bus_count: number
    bus_types: string[]
    overall_passed: boolean | null
    static_audit_violations: number | null
    dtc_passed: boolean | null
    vhil_passed: boolean | null
    vhil_summary: string | null
    qemu_sil_passed: boolean | null
    qemu_sil_status: string | null
    target_build: Record<string, unknown>
    has_firmware_bin: boolean
    has_board_dtb: boolean
  }
  viewers: {
    mcad_3d: boolean
    eda_3d: boolean
    eda_assembly_svg: boolean
    schematic_pages: string[]
    drawings: { process: string; svg: string; dxf: string }[]
  }
  code_files: { path: string; label: string }[]
}

export interface ProjectRecord {
  id: string
  user_id: string
  name: string
  slug: string
  description: string
  template_id: string
  board_type: string
  status: string
  design_sha256: string
  mcad_sha256: string
  fw_sha256: string
  homology_status: 'locked' | 'drift' | 'partial' | 'unbuilt'
  has_3d_viewer?: boolean
  created_at: string
  updated_at: string
}

export interface PipelineRunRecord {
  id: string
  stage: string
  status: string
  summary: Record<string, unknown>
  log_text?: string
  started_at: string
  finished_at: string | null
  duration_ms: number | null
}

export interface ToolCallRecord {
  id: string
  name: string
  repo: string
  arguments: Record<string, unknown>
  duration_ms?: number
  ok?: boolean
  preview?: string
  running?: boolean
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  tool_calls: ToolCallRecord[]
  provider_name?: string
  model_name?: string
  created_at: string
}

export interface EcosystemHealth {
  repos: Record<
    string,
    {
      name: string
      visibility: string
      license?: string
      optional?: boolean
      available?: boolean
      enabled?: boolean
      path: string
      ok: boolean
      version?: string
    }
  >
  toolchains: Record<string, unknown>
  atlas_available: boolean
  atlas_enabled: boolean
}

export interface AnalyticsOverview {
  days: number
  mask_ip: boolean
  source: 'backend_sqlite' | 'cloudflare_edge_d1' | 'browser_local_preview'
  kpi: {
    total_events: number
    page_views: number
    interactions: number
    compute_actions: number
    unique_visitors: number
    unique_ips: number
    active_users: number
    today_events: number
    today_unique_ips: number
    today_visitors: number
  }
  series: { bucket: string; events: number; page_views: number; unique_ips: number }[]
  top_events: { event_type: string; event_name: string; count: number; unique_ips: number }[]
  devices: { device_type: string; count: number }[]
  countries: { country: string; count: number; unique_ips: number }[]
  top_ips: {
    ip: string
    country: string
    city: string
    hits: number
    actions: number
    last_user: string
    last_seen: string
  }[]
}

export interface AnalyticsEventRow {
  id: number
  created_at: string
  event_type: string
  event_name: string
  path: string
  user_id: string
  username: string
  session_id: string
  project_id: string
  ip: string
  country: string
  city: string
  device_type: string
  user_agent?: string
  referrer?: string
  duration_ms?: number | null
  meta: Record<string, unknown>
}

export interface AnalyticsEventsPage {
  total: number
  limit: number
  offset: number
  mask_ip: boolean
  events: AnalyticsEventRow[]
}
