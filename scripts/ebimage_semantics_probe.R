#!/usr/bin/env Rscript
# 探测 EBImage 的精确算法语义（盘形核、连通性、特征公式、分水岭、中值滤波、缩放）

suppressPackageStartupMessages({
  library(EBImage)
  library(jsonlite)
})

cat("=== 1. makeBrush disc ===\n")
for (sz in c(1, 3, 5, 7, 11)) {
  b <- EBImage::makeBrush(sz, shape = "disc")
  cat(sprintf("size=%d dim=%dx%d sum=%d\n", sz, nrow(b), ncol(b), sum(b)))
  if (sz <= 7) print(b)
}

cat("\n=== 2. bwlabel connectivity (diagonal touching) ===\n")
m_diag <- matrix(0, nrow = 5, ncol = 5)
m_diag[2, 2] <- 1
m_diag[3, 3] <- 1
lbl_diag <- EBImage::bwlabel(m_diag)
print(lbl_diag)
cat("unique labels:", paste(sort(unique(as.integer(lbl_diag))), collapse = ","), "\n")

cat("\n=== 3. fillHull connectivity (diagonal-only closed ring vs 4-connected ring) ===\n")
# 8-connected diamond ring with a hole at (3,3)
m_ring8 <- matrix(0, nrow = 5, ncol = 5)
m_ring8[2, 3] <- 1; m_ring8[4, 3] <- 1; m_ring8[3, 2] <- 1; m_ring8[3, 4] <- 1
cat("4-neighbors around (3,3) -> fillHull:\n")
print(EBImage::fillHull(m_ring8))

# Diagonal-only ring around (3,3)
m_ring_diag <- matrix(0, nrow = 5, ncol = 5)
m_ring_diag[2, 2] <- 1; m_ring_diag[2, 4] <- 1; m_ring_diag[4, 2] <- 1; m_ring_diag[4, 4] <- 1
cat("Diagonal corners around (3,3) -> fillHull:\n")
print(EBImage::fillHull(m_ring_diag))

cat("\n=== 4. erode / dilate boundary handling ===\n")
m_edge <- matrix(1, nrow = 5, ncol = 5)
cat("All-ones 5x5 eroded by disc(3):\n")
print(EBImage::erode(m_edge, EBImage::makeBrush(3, shape = "disc")))
m_corner <- matrix(0, nrow = 5, ncol = 5)
m_corner[1, 1] <- 1
cat("Corner (1,1)=1 dilated by disc(3):\n")
print(EBImage::dilate(m_corner, EBImage::makeBrush(3, shape = "disc")))

cat("\n=== 5. computeFeatures.shape & moment on synthetic mask ===\n")
# Object 1: 5x3 rectangle at x=2..6, y=3..5
# Object 2: L-shape at x=10..13, y=2..6
m_feat <- matrix(0L, nrow = 20, ncol = 15)
m_feat[2:6, 3:5] <- 1L
m_feat[10:11, 2:6] <- 2L
m_feat[12:13, 5:6] <- 2L
# Object 3: single pixel at (18, 12)
m_feat[18, 12] <- 3L
# Object 4: 2x2 square at (15:16, 10:11)
m_feat[15:16, 10:11] <- 4L

sh <- EBImage::computeFeatures.shape(m_feat)
mo <- EBImage::computeFeatures.moment(m_feat)
cat("Shape:\n"); print(sh)
cat("Moment:\n"); print(mo)

cat("\n=== 6. distmap & watershed on two touching discs ===\n")
m_ws <- matrix(0, nrow = 30, ncol = 20)
for (x in 1:30) {
  for (y in 1:20) {
    if ((x - 10)^2 + (y - 10)^2 <= 25 || (x - 18)^2 + (y - 10)^2 <= 25) {
      m_ws[x, y] <- 1
    }
  }
}
dm <- EBImage::distmap(m_ws)
cat("distmap center values: (10,10)=", dm[10, 10], " (14,10)=", dm[14, 10], " (18,10)=", dm[18, 10], "\n")
ws1 <- EBImage::watershed(dm, tolerance = 1, ext = 1)
cat("watershed(tol=1, ext=1) label counts:\n")
print(table(as.integer(ws1)))

cat("\n=== 7. medianFilter on 5x5 ramp ===\n")
m_med <- matrix(seq(0, 1, length.out = 25), nrow = 5, ncol = 5)
mf <- EBImage::medianFilter(EBImage::Image(m_med), 1)
print(round(EBImage::imageData(mf), 6))

cat("\n=== 8. resize dimensions ===\n")
m_res <- EBImage::Image(array(0.5, dim = c(100, 75, 3)), colormode = "Color")
r2 <- EBImage::resize(m_res, dim(m_res)[1] / 2)
cat("resize 100x75 by /2 -> dim:", paste(dim(r2), collapse = "x"), "\n")
