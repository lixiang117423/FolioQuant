# Third-Party Notices

This project (**FolioQuant**, repository `FolioQuant`) is a clean-room Rust reimplementation and desktop upgrade
of the original **LeAFtool** (Lesion Area Finding tool) R package, preserving numerical
compatibility with its published image analysis algorithms.

## Upstream Attributions

1. **LeAFtool (CIRAD-INRA)**
   - Authors: Sebastien Ravel, Francois Bonnot, Elisabeth Fournier, Sajid Ali
   - Repository: https://github.com/sravel/LeAFtool_R
   - License: GNU General Public License v3.0 (GPL-3) / CeCILL-C
   - Copyright 2019 CIRAD-INRA

2. **EBImage (Bioconductor)**
   - Image morphology, distance transform, watershed, and shape/moment feature definitions
     are aligned against Bioconductor `EBImage` (LGPL >= 2.1).
   - Repository: https://bioconductor.org/packages/EBImage

3. **LIBSVM**
   - Authors: Chih-Chung Chang and Chih-Jen Lin
   - License: BSD-3-Clause
   - Used for bit-exact RBF-kernel Support Vector Machine (SVM) parity with R `e1071::svm`.
