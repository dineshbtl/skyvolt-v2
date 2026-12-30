/** Shared PostgREST column lists — avoids select('*') on large survey tables. */

const SURVEY_CORE_COLUMNS = [
  'id',
  'project_id',
  'beneficiary_name',
  'service_no',
  'aadhar_no',
  'mobile',
  'pan_no',
  'contracted_load',
  'status',
  'upload_date',
  'approved_date',
  'submitted_by_id',
  'submitted_at',
  'installer_id',
  'discom_name',
  'plant_type',
  'building_height',
  'total_roofs',
  'roof_type',
  'site_details',
  'site_location',
  'bank_details',
  'created_at',
  'updated_at',
] as const

/** Denormalized installation columns (migration 00032). Omitted from default lists until applied. */
export const SURVEY_DENORM_INSTALL_COLUMNS = ['latest_installation_id', 'latest_installation_status'] as const

/** Paginated UI lists (surveys page, assignments). */
export const SURVEY_LIST_COLUMNS = [...SURVEY_CORE_COLUMNS].join(',')

/** Offline bootstrap — omits uploads/activity JSON blobs. */
export const SURVEY_SYNC_COLUMNS = [...SURVEY_CORE_COLUMNS].join(',')

/** List + denormalized installation columns when migration 00032 is applied. */
export const SURVEY_LIST_COLUMNS_WITH_DENORM = [...SURVEY_CORE_COLUMNS, ...SURVEY_DENORM_INSTALL_COLUMNS].join(',')

const SURVEY_PICKER_BASE_COLUMNS = [
  'id',
  'beneficiary_name',
  'service_no',
  'aadhar_no',
  'mobile',
  'status',
  'site_location',
  'site_details',
  'installer_id',
] as const

/** Installer survey picker API (minimal) — includes denorm columns when migration 00032 is applied. */
export const SURVEY_PICKER_COLUMNS = [...SURVEY_PICKER_BASE_COLUMNS, ...SURVEY_DENORM_INSTALL_COLUMNS].join(',')

/** Same picker shape without denorm columns (pre-00032 databases). */
export const SURVEY_PICKER_COLUMNS_LEGACY = [...SURVEY_PICKER_BASE_COLUMNS].join(',')

/** surveys_with_latest_installation view (migration 00028) before denorm 00032. */
export const SURVEY_PICKER_VIEW_COLUMNS = [
  ...SURVEY_PICKER_BASE_COLUMNS,
  'installation_id',
  'installation_status',
].join(',')
