import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";

export interface SystemInfo {
  cpu_cores: number;
  recommended_threads: number;
  version: string;
}

export interface SubclassPreview {
  class: "background" | "limb" | "lesion";
  subclass: string;
  image_count: number;
}

export interface TrainingFolderPreview {
  valid: boolean;
  has_background: boolean;
  has_limb: boolean;
  has_lesion: boolean;
  subclasses: SubclassPreview[];
  total_images: number;
}

export interface LdScatterPoint {
  ld1: number;
  ld2: number;
  ld3: number | null;
  group: string;
  class: "background" | "limb" | "lesion";
}

export interface TrainingResult {
  model_path: string;
  groups: string[];
  confusion_matrix: number[][];
  error_rate_percent: number;
  total_pixels: number;
  ld_points: LdScatterPoint[];
}

export interface AnalysisConfig {
  model_path: string;
  path_images: string;
  path_result: string;
  file_images: string[] | null;
  leaf_area_min: number;
  leaf_border: number;
  lesion_border: number;
  lesion_area_min: number;
  lesion_area_max: number;
  lesion_eccentricity_min: number;
  lesion_eccentricity_max: number;
  lesion_color_border: string;
  lesion_color_bodies: string;
  leaf_color_border: string;
  leaf_color_bodies: string;
  blur_diameter: number;
  watershed_leaf_ext: number;
  watershed_lesion_ext: number;
  out_position: string;
  parallel_threads: number;
}

export interface AnalysisProgress {
  completed: number;
  total: number;
  current_sample: string;
}

export interface SampleStatus {
  leaf_name: string;
  status: string;
  message: string;
  leaves_found: number;
  lesions_found: number;
}

export interface AnalysisBatchResult {
  samples: SampleStatus[];
  merge_resume_path: string;
}

export interface LesionRow {
  image: string;
  leaf_number: number;
  leaf_surface: number;
  lesion_status: "keep" | "remove" | string;
  lesion_number: number;
  lesion_surface: number;
  lesion_perimeter: number;
  lesion_radius_mean: number;
  lesion_radius_sd: number;
  lesion_radius_min: number;
  lesion_radius_max: number;
  m_cx: number;
  m_cy: number;
  m_majoraxis: number;
  m_eccentricity: number;
  m_theta: number;
}

export interface LeafSummaryRow {
  image: string;
  leaf_number: number;
  leaf_surface: number;
  lesion_nb: number;
  lesion_surface: number;
  pourcent_lesions: number;
}

export interface EditLeafMaskMeta {
  leaf_number: number;
  leaf_surface: number;
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  mask_width: number;
  mask_height: number;
  lesion_mask_file: string;
}

export interface LeafMaskPayload {
  meta: EditLeafMaskMeta;
  labels_b64: string;
}

export interface EditSamplePayload {
  sample_name: string;
  image_width: number;
  image_height: number;
  out_position: string;
  original_jpeg_b64: string;
  leaf_mask_b64: string;
  leaves: LeafMaskPayload[];
  all_lesions: LesionRow[];
  leaf_summary: LeafSummaryRow[];
  batch_resume: LeafSummaryRow[];
}

export interface SaveEditRequest {
  sample_name: string;
  lesion_rows: LesionRow[];
  lesion_color_border: string;
  lesion_color_bodies: string;
  leaf_color_border: string;
  leaf_color_bodies: string;
}

export interface SaveEditResponse {
  leaf_summary: LeafSummaryRow[];
  batch_resume: LeafSummaryRow[];
}

export async function pickFolder(title: string): Promise<string | null> {
  const res = await open({ directory: true, multiple: false, title });
  return typeof res === "string" ? res : null;
}

export async function pickModelFile(title: string): Promise<string | null> {
  const res = await open({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: "LeAFtool Model", extensions: ["json"] }],
  });
  return typeof res === "string" ? res : null;
}

export function getSystemInfo(): Promise<SystemInfo> {
  return invoke("get_system_info");
}

export function inspectTrainingDir(path: string): Promise<TrainingFolderPreview> {
  return invoke("inspect_training_dir", { path });
}

export function runTraining(req: {
  path_training: string;
  method: string;
  colormodel: string;
  seed: number | null;
}): Promise<TrainingResult> {
  return invoke("run_training", { req });
}

export function runAnalysis(cfg: AnalysisConfig): Promise<AnalysisBatchResult> {
  return invoke("run_analysis", { cfg });
}

export function onAnalysisProgress(
  cb: (p: AnalysisProgress) => void,
): Promise<UnlistenFn> {
  return listen<AnalysisProgress>("analysis-progress", (e) => cb(e.payload));
}

export function listEditSamples(resultDir: string): Promise<string[]> {
  return invoke("list_edit_samples_cmd", { resultDir });
}

export function loadEditSample(
  resultDir: string,
  sampleName: string,
): Promise<EditSamplePayload> {
  return invoke("load_edit_sample_cmd", { resultDir, sampleName });
}

export function saveEditSample(
  resultDir: string,
  req: SaveEditRequest,
): Promise<SaveEditResponse> {
  return invoke("save_edit_sample_cmd", { resultDir, req });
}

export function runResize(inputDir: string, factor: number): Promise<string> {
  return invoke("run_resize", { inputDir, factor });
}

export function runSplit(req: {
  input_dir: string;
  split_vertical: number;
  split_horizontal: number;
  margin_top: number;
  margin_right: number;
  margin_bottom: number;
  margin_left: number;
  num_order: string;
}): Promise<string> {
  return invoke("run_split", { req });
}

export function decodeU32LeBase64(b64: string): Uint32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Uint32Array(bytes.buffer);
}
