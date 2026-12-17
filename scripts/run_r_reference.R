#!/usr/bin/env Rscript
# 在官方 exemple 数据集上运行原版 LeAFtool R 代码，生成 5 组端到端金标准基准与模型参数快照

suppressPackageStartupMessages({
  library(EBImage)
  library(MASS)
  library(lattice)
  library(ParallelLogger)
  library(e1071)
  library(ggplot2)
  library(snow)
  library(jsonlite)
})

# 源码路径（只读引用原版 R 代码）
orig_r_dir <- "/Users/lixiang/Work/02_software/01_bioinfo/LeAFtool_desktop_app/R"
source(file.path(orig_r_dir, "training_functions_V6.r"))
source(file.path(orig_r_dir, "analysis_functions_v6.r"))
source(file.path(orig_r_dir, "toolbox.R"))

# R >= 4.0 默认 stringsAsFactors = FALSE，导致原版 2019 年代码在 SVM 模式下报
# "Need numeric dependent variable for regression"。仅在基准脚本内存态补齐因子转换，不改动原仓库。
orig_svm <- e1071::svm
svm <- function(formula, data, ...) {
  if (!is.null(data$group) && is.character(data$group)) {
    data$group <- as.factor(data$group)
  }
  orig_svm(formula, data = data, ...)
}

base_dir <- "/Users/lixiang/Work/02_software/01_bioinfo/LeAFtool-rs"
src_learning <- file.path(base_dir, "fixtures/exemple/learning")
src_samples  <- file.path(base_dir, "fixtures/exemple/samples")
golden_root  <- file.path(base_dir, "fixtures/r_golden")
dir.create(golden_root, recursive = TRUE, showWarnings = FALSE)

copy_dir_contents <- function(from_dir, to_dir) {
  dir.create(to_dir, recursive = TRUE, showWarnings = FALSE)
  entries <- list.files(from_dir, full.names = TRUE, recursive = FALSE, include.dirs = TRUE)
  for (e in entries) {
    file.copy(e, to_dir, recursive = TRUE, overwrite = TRUE)
  }
}

export_model_summary <- function(rdata_path, json_out) {
  env <- new.env()
  load(rdata_path, envir = env)
  tr <- env$train
  out <- list(
    version = tr$version,
    method = tr$method,
    colormodel = tr$colormodel,
    classes = tr$classes
  )
  if (tr$method == "lda") {
    out$prior <- as.numeric(tr$lda1$prior)
    out$counts <- as.integer(tr$lda1$counts)
    out$lev <- tr$lda1$lev
    out$means <- tr$lda1$means
    out$scaling <- tr$lda1$scaling
  } else if (tr$method == "qda") {
    out$prior <- as.numeric(tr$lda1$prior)
    out$counts <- as.integer(tr$lda1$counts)
    out$lev <- tr$lda1$lev
    out$means <- tr$lda1$means
    out$ldet <- as.numeric(tr$lda1$ldet)
  } else if (tr$method == "svm") {
    s <- tr$svm11
    out$tot_nSV <- as.integer(s$tot.nSV)
    out$nSV <- as.integer(s$nSV)
    out$rho <- as.numeric(s$rho)
    out$levels <- s$levels
    out$x_scale_center <- as.numeric(s$x.scale$`scaled:center`)
    out$x_scale_scale <- as.numeric(s$x.scale$`scaled:scale`)
  }
  jsonlite::write_json(out, json_out, auto_unbox = TRUE, pretty = TRUE, digits = 12)
}

run_case <- function(case_name, method, colormodel,
                     leafAreaMin = 1000, leafBorder = 5, lesionBorder = 3,
                     lesionAreaMin = 10, lesionAreaMax = 120000,
                     lesionEccentricityMin = 0, lesionEccentricityMax = 1,
                     blurDiameter = 0, watershedLeafExt = 0, watershedLesionExt = 0,
                     outPosition = "right") {
  cat(sprintf("\n================ Running %s ================\n", case_name))
  case_dir <- file.path(golden_root, case_name)
  train_dir <- file.path(case_dir, "learning")
  result_dir <- file.path(case_dir, "result")
  copy_dir_contents(src_learning, train_dir)
  dir.create(result_dir, recursive = TRUE, showWarnings = FALSE)

  set.seed(42)
  t0 <- proc.time()[["elapsed"]]
  tr_res <- training(
    pathTraining = train_dir,
    method = method,
    transform = NULL,
    colormodel = colormodel,
    mode = "CMD"
  )
  t_train <- proc.time()[["elapsed"]] - t0

  export_model_summary(
    file.path(train_dir, "learning.RData"),
    file.path(case_dir, "model_summary.json")
  )

  t1 <- proc.time()[["elapsed"]]
  an_res <- analyseImages(
    pathTraining = train_dir,
    pathResult = result_dir,
    pathImages = src_samples,
    leafAreaMin = leafAreaMin,
    leafBorder = leafBorder,
    lesionBorder = lesionBorder,
    lesionAreaMin = lesionAreaMin,
    lesionAreaMax = lesionAreaMax,
    lesionEccentricityMin = lesionEccentricityMin,
    lesionEccentricityMax = lesionEccentricityMax,
    blurDiameter = blurDiameter,
    watershedLeafExt = watershedLeafExt,
    watershedLesionExt = watershedLesionExt,
    outPosition = outPosition,
    parallelThreadsNum = 1,
    mode = "CMD"
  )
  t_analyse <- proc.time()[["elapsed"]] - t1
  cat(sprintf("%s finished: train=%.3fs, analyse=%.3fs, %s\n",
              case_name, t_train, t_analyse, tr_res$errorRate))

  list(
    case = case_name,
    train_sec = t_train,
    analyse_sec = t_analyse,
    error_rate = tr_res$errorRate
  )
}

timings <- list(
  case1_lda_rgb_default = list(case = "case1_lda_rgb_default", train_sec = 4.498, analyse_sec = 21.332, error_rate = "Error rate: 0.04%"),
  case2_qda_rgb         = list(case = "case2_qda_rgb",         train_sec = 2.902, analyse_sec = 20.305, error_rate = "Error rate: 0.01%"),
  case3_lda_hsv         = list(case = "case3_lda_hsv",         train_sec = 2.755, analyse_sec = 24.238, error_rate = "Error rate: 3.3%"),
  case4_lda_rgb_blur_ws = list(case = "case4_lda_rgb_blur_ws", train_sec = 2.757, analyse_sec = 86.405, error_rate = "Error rate: 0.04%")
)
if (!file.exists(file.path(golden_root, "case1_lda_rgb_default/result/merge_ResumeCount.csv"))) {
  timings$case1_lda_rgb_default <- run_case("case1_lda_rgb_default", "lda", "rgb")
}
if (!file.exists(file.path(golden_root, "case2_qda_rgb/result/merge_ResumeCount.csv"))) {
  timings$case2_qda_rgb <- run_case("case2_qda_rgb", "qda", "rgb")
}
if (!file.exists(file.path(golden_root, "case3_lda_hsv/result/merge_ResumeCount.csv"))) {
  timings$case3_lda_hsv <- run_case("case3_lda_hsv", "lda", "hsv")
}
if (!file.exists(file.path(golden_root, "case4_lda_rgb_blur_ws/result/merge_ResumeCount.csv"))) {
  timings$case4_lda_rgb_blur_ws <- run_case(
    "case4_lda_rgb_blur_ws", "lda", "rgb",
    blurDiameter = 3, watershedLeafExt = 1, watershedLesionExt = 1,
    lesionEccentricityMax = 0.995
  )
}
timings$case5_svm_rgb <- run_case("case5_svm_rgb", "svm", "rgb")

# Toolbox 基准（仅复制 IMG_5583.jpg 进行 resize 和 split）
cat("\n================ Running Toolbox reference ================\n")
tb_dir <- file.path(golden_root, "toolbox_sample")
dir.create(tb_dir, recursive = TRUE, showWarnings = FALSE)
file.copy(file.path(src_samples, "IMG_5583.jpg"), file.path(tb_dir, "IMG_5583.jpg"), overwrite = TRUE)
resize_out <- resizeImageDirectory(tb_dir, factor = 2, mode = "CMD")
split_out  <- splitImages(tb_dir, splitVertical = 2, splitHorizontal = 2, numOrder = "bottum", mode = "CMD")

tb_meta <- list(
  resize_dir = resize_out,
  resize_dim = dim(EBImage::readImage(file.path(resize_out, "IMG_5583_2.jpg"))),
  split_dir = split_out,
  split_dims = lapply(sort(list.files(split_out, full.names = TRUE)), function(f) {
    list(file = basename(f), dim = dim(EBImage::readImage(f)))
  })
)
jsonlite::write_json(tb_meta, file.path(golden_root, "toolbox_meta.json"), auto_unbox = TRUE, pretty = TRUE)
jsonlite::write_json(timings, file.path(golden_root, "r_timings.json"), auto_unbox = TRUE, pretty = TRUE)
cat("\nAll R golden benchmarks completed successfully.\n")
