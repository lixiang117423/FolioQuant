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
  px_per_cm: number | null;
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
  px_per_cm: number | null;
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

export type SuperClassName = "background" | "limb" | "lesion";

export interface SourceImageEntry {
  path: string;
  file_name: string;
  stem: string;
}

export interface SourceImagePayload {
  path: string;
  file_name: string;
  stem: string;
  width: number;
  height: number;
  preview_jpeg_b64: string;
}

export interface CropRegionSpec {
  id: string;
  source_path: string;
  class: SuperClassName;
  subclass?: string | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SavedCropItem {
  id: string;
  saved_path: string;
  class: SuperClassName;
  subclass: string | null;
  width: number;
  height: number;
  pixels: number;
}

export interface ExportCropsResult {
  output_dir: string;
  saved: SavedCropItem[];
  folder_preview: TrainingFolderPreview;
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
    filters: [{ name: "FolioQuant / LeAFtool Model", extensions: ["json"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageFiles(title: string): Promise<string[]> {
  const res = await open({
    directory: false,
    multiple: true,
    title,
    filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "tif", "tiff"] }],
  });
  if (Array.isArray(res)) {
    return res.filter((p): p is string => typeof p === "string");
  }
  return typeof res === "string" ? [res] : [];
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
  parallel_threads?: number;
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

export function listSourceImages(dir: string): Promise<SourceImageEntry[]> {
  return invoke("list_source_images_cmd", { dir });
}

export function loadSourceImage(path: string): Promise<SourceImagePayload> {
  return invoke("load_source_image_cmd", { path });
}

export interface SampleCropSpec {
  id: string;
  source_path: string;
  sample_name?: string | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SavedSampleCropItem {
  id: string;
  source_path: string;
  saved_path: string;
  file_name: string;
  width: number;
  height: number;
}

export interface ExportSampleCropsResult {
  output_dir: string;
  saved: SavedSampleCropItem[];
  total_images_in_dir: number;
}

export interface GridExtractConfig {
  cols: number;
  rows: number;
  outer_top: number;
  outer_right: number;
  outer_bottom: number;
  outer_left: number;
  cell_padding: number;
  num_order: "bottom" | "right";
}

export function exportTrainingCrops(
  outputDir: string,
  regions: CropRegionSpec[],
): Promise<ExportCropsResult> {
  return invoke("export_training_crops_cmd", { outputDir, regions });
}

export function exportSampleCrops(
  outputDir: string,
  regions: SampleCropSpec[],
  parallelThreads?: number,
): Promise<ExportSampleCropsResult> {
  return invoke("export_sample_crops_cmd", { outputDir, regions, parallelThreads });
}

export function exportGridSamples(
  sourcePaths: string[],
  outputDir: string,
  config: GridExtractConfig,
  parallelThreads?: number,
): Promise<ExportSampleCropsResult> {
  return invoke("export_grid_samples_cmd", { sourcePaths, outputDir, config, parallelThreads });
}

export function runResize(
  inputDir: string,
  factor: number,
  parallelThreads?: number,
): Promise<string> {
  return invoke("run_resize", { inputDir, factor, parallelThreads });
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
  parallel_threads?: number;
}): Promise<string> {
  return invoke("run_split", { req });
}

export function pxToCm2(pixels: number, pxPerCm: number | null | undefined): number | null {
  if (!pxPerCm || !Number.isFinite(pxPerCm) || pxPerCm <= 0) return null;
  return pixels / (pxPerCm * pxPerCm);
}

export function formatCm2(
  pixels: number,
  pxPerCm: number | null | undefined,
  digits = 4,
): string {
  const val = pxToCm2(pixels, pxPerCm);
  if (val === null) return "—";
  return val.toFixed(digits);
}

export function decodeU32LeBase64(b64: string): Uint32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Uint32Array(bytes.buffer);
}
