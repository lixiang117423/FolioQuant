pub mod classifier;
pub mod color;
pub mod crop;
pub mod edit_state;
pub mod error;
pub mod features;
pub mod image_io;
pub mod morphology;
pub mod pipeline;
pub mod render;
pub mod toolbox;

#[cfg(test)]
mod tests {
    use crate::classifier::lda::LdaModel;
    use crate::classifier::qda::QdaModel;
    use crate::classifier::svm::SvmModel;
    use crate::color::rgb_to_hsv;
    use crate::features::compute_shape_and_moments;
    use crate::morphology::{
        bwlabel, dilate_binary, distmap_euclidean, erode_binary, fill_hull, watershed, DiscBrush,
    };

    #[test]
    fn test_make_brush_matches_ebimage_probe() {
        assert_eq!(DiscBrush::new(1).offsets.len(), 1);
        assert_eq!(DiscBrush::new(3).offsets.len(), 9);
        assert_eq!(DiscBrush::new(5).offsets.len(), 21);
        assert_eq!(DiscBrush::new(7).offsets.len(), 37);
        assert_eq!(DiscBrush::new(11).offsets.len(), 97);
    }

    #[test]
    fn test_bwlabel_4_connected_matches_ebimage() {
        let mut m = vec![0u8; 25];
        m[1 + 1 * 5] = 1;
        m[2 + 2 * 5] = 1;
        let lbl = bwlabel(&m, 5, 5);
        assert_eq!(lbl[1 + 1 * 5], 1);
        assert_eq!(lbl[2 + 2 * 5], 2);
    }

    #[test]
    fn test_fill_hull_4_connected_matches_ebimage() {
        let mut m = vec![0u8; 25];
        m[1 + 2 * 5] = 1;
        m[3 + 2 * 5] = 1;
        m[2 + 1 * 5] = 1;
        m[2 + 3 * 5] = 1;
        let filled = fill_hull(&m, 5, 5);
        assert_eq!(filled[2 + 2 * 5], 1);

        let mut diag = vec![0u8; 25];
        diag[1 + 1 * 5] = 1;
        diag[1 + 3 * 5] = 1;
        diag[3 + 1 * 5] = 1;
        diag[3 + 3 * 5] = 1;
        let filled_diag = fill_hull(&diag, 5, 5);
        assert_eq!(filled_diag[2 + 2 * 5], 0);
    }

    #[test]
    fn test_erode_dilate_boundary_matches_ebimage() {
        let brush = DiscBrush::new(3);
        let all_ones = vec![1u8; 25];
        let er = erode_binary(&all_ones, 5, 5, &brush);
        assert!(er.iter().all(|&v| v == 1));

        let mut corner = vec![0u8; 25];
        corner[0] = 1;
        let di = dilate_binary(&corner, 5, 5, &brush);
        assert_eq!(di.iter().map(|&v| v as usize).sum::<usize>(), 4);
    }

    #[test]
    fn test_shape_and_moment_features_match_ebimage_probe() {
        let w = 20;
        let h = 15;
        let mut m = vec![0u32; w * h];
        // Object 1: x=1..=5 (R 2..6), y=2..=4 (R 3..5)
        for y in 2..=4 {
            for x in 1..=5 {
                m[x + y * w] = 1;
            }
        }
        // Object 2: L-shape x=9..=10 (R 10..11), y=1..=5 (R 2..6) and x=11..=12 (R 12..13), y=4..=5 (R 5..6)
        for y in 1..=5 {
            for x in 9..=10 {
                m[x + y * w] = 2;
            }
        }
        for y in 4..=5 {
            for x in 11..=12 {
                m[x + y * w] = 2;
            }
        }
        // Object 3: single pixel at (17, 11) -> R (18, 12)
        m[17 + 11 * w] = 3;
        // Object 4: 2x2 at x=14..=15, y=9..=10 -> R (15:16, 10:11)
        for y in 9..=10 {
            for x in 14..=15 {
                m[x + y * w] = 4;
            }
        }

        let (sh, mo) = compute_shape_and_moments(&m, w, h);
        // Probe: 1 -> area=15, perim=12, r.mean=1.7167605, r.sd=0.4684015, r.min=1, r.max=2.2360680
        assert_eq!(sh[&1].s_area, 15);
        assert_eq!(sh[&1].s_perimeter, 12);
        assert!((sh[&1].s_radius_mean - 1.7167605).abs() < 1e-6);
        assert!((sh[&1].s_radius_sd - 0.4684015).abs() < 1e-6);
        assert!((sh[&1].s_radius_min - 1.0).abs() < 1e-6);
        assert!((sh[&1].s_radius_max - 2.2360680).abs() < 1e-6);

        assert!((mo[&1].m_cx - 4.0).abs() < 1e-6);
        assert!((mo[&1].m_cy - 4.0).abs() < 1e-6);
        assert!((mo[&1].m_majoraxis - 5.656854).abs() < 1e-5);
        assert!((mo[&1].m_eccentricity - 0.8164966).abs() < 1e-6);

        // Object 2
        assert_eq!(sh[&2].s_area, 14);
        assert_eq!(sh[&2].s_perimeter, 13);
        assert!((sh[&2].s_radius_mean - 1.6906615).abs() < 1e-6);
        assert!((sh[&2].s_radius_sd - 0.6102728).abs() < 1e-6);
        assert!((mo[&2].m_cx - 11.0714286).abs() < 1e-5);
        assert!((mo[&2].m_cy - 4.4285714).abs() < 1e-5);
        assert!((mo[&2].m_majoraxis - 6.027241).abs() < 1e-5);
        assert!((mo[&2].m_eccentricity - 0.8169798).abs() < 1e-6);
        assert!((mo[&2].m_theta - 1.100415).abs() < 1e-5);
    }

    #[test]
    fn test_distmap_and_watershed_on_touching_discs() {
        let w = 30;
        let h = 20;
        let mut m = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let rx = (x + 1) as i32;
                let ry = (y + 1) as i32;
                if (rx - 10).pow(2) + (ry - 10).pow(2) <= 25
                    || (rx - 18).pow(2) + (ry - 10).pow(2) <= 25
                {
                    m[x + y * w] = 1;
                }
            }
        }
        let dm = distmap_euclidean(&m, w, h);
        // Probe: (10,10)=5.09902, (14,10)=4, (18,10)=5.09902
        assert!((dm[9 + 9 * w] - 5.0990195).abs() < 1e-5);
        assert!((dm[13 + 9 * w] - 4.0).abs() < 1e-5);
        assert!((dm[17 + 9 * w] - 5.0990195).abs() < 1e-5);

        let ws = watershed(&dm, w, h, 1.0, 1);
        let max_lbl = *ws.iter().max().unwrap();
        assert_eq!(max_lbl, 2);
        let c1 = ws.iter().filter(|&&v| v == 1).count();
        let c2 = ws.iter().filter(|&&v| v == 2).count();
        assert_eq!(c1 + c2, 73 + 80);
    }

    #[test]
    fn test_rgb_to_hsv_and_classifiers_sanity() {
        let hsv = rgb_to_hsv(0.2, 0.8, 0.4);
        assert!((hsv[2] - 0.8).abs() < 1e-12);
        assert!((hsv[1] - 0.75).abs() < 1e-12);

        let mut feats = Vec::new();
        let mut labels = Vec::new();
        for i in 0..30 {
            let d1 = ((i % 5) as f64 - 2.0) * 0.01;
            let d2 = (((i / 5) % 3) as f64 - 1.0) * 0.01;
            let d3 = ((i / 15) as f64 - 0.5) * 0.01;
            feats.push([0.1 + d1, 0.1 + d2, 0.8 + d3]);
            labels.push(0);
            feats.push([0.1 + d2, 0.7 + d1, 0.1 + d3]);
            labels.push(1);
            feats.push([0.8 + d1, 0.2 + d3, 0.1 + d2]);
            labels.push(2);
        }
        let lda = LdaModel::fit(&feats, &labels, 3).unwrap();
        let qda = QdaModel::fit(&feats, &labels, 3).unwrap();
        let svm = SvmModel::fit(&feats, &labels, 3, 10.0, 1.8).unwrap();

        assert_eq!(lda.predict_one([0.1, 0.1, 0.8]), 0);
        assert_eq!(lda.predict_one([0.1, 0.7, 0.1]), 1);
        assert_eq!(lda.predict_one([0.8, 0.2, 0.1]), 2);

        assert_eq!(qda.predict_one([0.1, 0.1, 0.8]), 0);
        assert_eq!(qda.predict_one([0.1, 0.7, 0.1]), 1);
        assert_eq!(qda.predict_one([0.8, 0.2, 0.1]), 2);

        assert_eq!(svm.predict_one([0.1, 0.1, 0.8]), 0);
        assert_eq!(svm.predict_one([0.1, 0.7, 0.1]), 1);
        assert_eq!(svm.predict_one([0.8, 0.2, 0.1]), 2);
    }

    #[test]
    fn test_edit_session_summarize_and_toggle() {
        use crate::edit_state::summarize_lesions_by_leaf;
        use crate::pipeline::LesionRow;

        let mut rows = vec![
            LesionRow {
                image: "IMG_1".into(),
                leaf_number: 1,
                leaf_surface: 1000,
                lesion_status: "keep".into(),
                lesion_number: 1,
                lesion_surface: 100,
                lesion_perimeter: 40,
                lesion_radius_mean: 5.0,
                lesion_radius_sd: 0.5,
                lesion_radius_min: 4.0,
                lesion_radius_max: 6.0,
                m_cx: 50.0,
                m_cy: 50.0,
                m_majoraxis: 10.0,
                m_eccentricity: 0.3,
                m_theta: 0.0,
            },
            LesionRow {
                image: "IMG_1".into(),
                leaf_number: 1,
                leaf_surface: 1000,
                lesion_status: "keep".into(),
                lesion_number: 2,
                lesion_surface: 50,
                lesion_perimeter: 25,
                lesion_radius_mean: 3.0,
                lesion_radius_sd: 0.2,
                lesion_radius_min: 2.5,
                lesion_radius_max: 3.5,
                m_cx: 80.0,
                m_cy: 80.0,
                m_majoraxis: 6.0,
                m_eccentricity: 0.2,
                m_theta: 0.0,
            },
        ];
        let s1 = summarize_lesions_by_leaf(&rows);
        assert_eq!(s1.len(), 1);
        assert_eq!(s1[0].lesion_nb, 2);
        assert_eq!(s1[0].lesion_surface, 150);
        assert!((s1[0].pourcent_lesions - 15.0).abs() < 1e-9);

        rows[0].lesion_status = "remove".into();
        let s2 = summarize_lesions_by_leaf(&rows);
        assert_eq!(s2[0].lesion_nb, 1);
        assert_eq!(s2[0].lesion_surface, 50);
        assert!((s2[0].pourcent_lesions - 5.0).abs() < 1e-9);
    }

    #[test]
    fn test_tsv_cm2_scale_and_backwards_compat() {
        use crate::edit_state::{read_all_lesions_tsv, read_merge_tsv};
        use crate::pipeline::{write_all_lesions_tsv, write_merge_tsv, LeafSummaryRow, LesionRow};
        use std::path::PathBuf;
        use std::time::{SystemTime, UNIX_EPOCH};

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/test_tmp")
            .join(format!("tsv_cm2_{}_{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let merge_rows = vec![LeafSummaryRow {
            image: "leafA".into(),
            leaf_number: 1,
            leaf_surface: 25000,
            lesion_nb: 2,
            lesion_surface: 5000,
            pourcent_lesions: 20.0,
        }];
        let lesion_rows = vec![LesionRow {
            image: "leafA".into(),
            leaf_number: 1,
            leaf_surface: 25000,
            lesion_status: "keep".into(),
            lesion_number: 1,
            lesion_surface: 5000,
            lesion_perimeter: 300,
            lesion_radius_mean: 12.0,
            lesion_radius_sd: 1.0,
            lesion_radius_min: 10.0,
            lesion_radius_max: 14.0,
            m_cx: 50.0,
            m_cy: 60.0,
            m_majoraxis: 20.0,
            m_eccentricity: 0.4,
            m_theta: 0.1,
        }];

        // 无比例尺时严格保持原版 6 列与 16 列
        let m_raw = dir.join("merge_raw.csv");
        let a_raw = dir.join("all_raw.csv");
        write_merge_tsv(&m_raw, &merge_rows, None).unwrap();
        write_all_lesions_tsv(&a_raw, &lesion_rows, None).unwrap();
        assert_eq!(
            std::fs::read_to_string(&m_raw)
                .unwrap()
                .lines()
                .next()
                .unwrap()
                .split('\t')
                .count(),
            6
        );
        assert_eq!(
            std::fs::read_to_string(&a_raw)
                .unwrap()
                .lines()
                .next()
                .unwrap()
                .split('\t')
                .count(),
            16
        );

        // 100 px/cm -> 10000 px/cm² -> leaf=2.5 cm², lesion=0.5 cm², perimeter=3.0 cm
        let m_cm = dir.join("merge_cm2.csv");
        let a_cm = dir.join("all_cm2.csv");
        write_merge_tsv(&m_cm, &merge_rows, Some(100.0)).unwrap();
        write_all_lesions_tsv(&a_cm, &lesion_rows, Some(100.0)).unwrap();

        let m_text = std::fs::read_to_string(&m_cm).unwrap();
        let m_lines: Vec<&str> = m_text.lines().collect();
        assert_eq!(m_lines[0].split('\t').count(), 8);
        assert!(m_lines[1].ends_with("\t2.500000\t0.500000"));

        let a_text = std::fs::read_to_string(&a_cm).unwrap();
        let a_lines: Vec<&str> = a_text.lines().collect();
        assert_eq!(a_lines[0].split('\t').count(), 19);
        assert!(a_lines[1].ends_with("\t2.500000\t0.500000\t3.000000"));

        // 回读兼容
        assert_eq!(read_merge_tsv(&m_cm).unwrap()[0].leaf_surface, 25000);
        assert_eq!(read_all_lesions_tsv(&a_cm).unwrap()[0].lesion_surface, 5000);
    }
}
