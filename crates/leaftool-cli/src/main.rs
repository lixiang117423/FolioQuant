use anyhow::Result;
use clap::{Parser, Subcommand};
use leaftool_core::classifier::ClassifierMethod;
use leaftool_core::color::{ColorModel, PixelTransform};
use leaftool_core::pipeline::{analyse_images, train_folder, AnalysisConfig, TrainingConfig};
use leaftool_core::toolbox::{resize_image_directory, split_images, SplitConfig};
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    name = "leaftool",
    version,
    about = "LeAFtool-rs: high-performance plant leaf lesion image analysis CLI"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Train a pixel classifier (LDA / QDA / SVM) from background/limb/lesion folders
    Train {
        #[arg(long)]
        input: PathBuf,
        #[arg(long, default_value = "lda")]
        method: String,
        #[arg(long, default_value = "rgb")]
        colormodel: String,
        #[arg(long)]
        model_out: Option<PathBuf>,
        #[arg(long)]
        seed: Option<u64>,
    },
    /// Analyse leaf images using a trained .leaftool.json model
    Analyse {
        #[arg(long)]
        model: PathBuf,
        #[arg(long)]
        images: PathBuf,
        #[arg(long)]
        output: PathBuf,
        #[arg(long, default_value_t = 1000)]
        leaf_area_min: usize,
        #[arg(long, default_value_t = 5)]
        leaf_border: usize,
        #[arg(long, default_value_t = 3)]
        lesion_border: usize,
        #[arg(long, default_value_t = 10)]
        lesion_area_min: usize,
        #[arg(long, default_value_t = 120000)]
        lesion_area_max: usize,
        #[arg(long, default_value_t = 0.0)]
        lesion_eccentricity_min: f64,
        #[arg(long, default_value_t = 1.0)]
        lesion_eccentricity_max: f64,
        #[arg(long, default_value = "#0000FF11")]
        lesion_color_border: String,
        #[arg(long, default_value = "#FE8E0000")]
        lesion_color_bodies: String,
        #[arg(long, default_value = "#FF000000")]
        leaf_color_border: String,
        #[arg(long, default_value = "#FF000000")]
        leaf_color_bodies: String,
        #[arg(long, default_value_t = 0)]
        blur_diameter: usize,
        #[arg(long, default_value_t = 0)]
        watershed_leaf_ext: usize,
        #[arg(long, default_value_t = 0)]
        watershed_lesion_ext: usize,
        #[arg(long, default_value = "right")]
        out_position: String,
        #[arg(long, default_value_t = 1)]
        threads: usize,
    },
    /// Batch resize images in a directory
    Resize {
        #[arg(long)]
        input: PathBuf,
        #[arg(long, default_value_t = 2.0)]
        factor: f64,
    },
    /// Batch split images in a directory into a grid
    Split {
        #[arg(long)]
        input: PathBuf,
        #[arg(long, default_value_t = 1)]
        vertical: usize,
        #[arg(long, default_value_t = 1)]
        horizontal: usize,
        #[arg(long, default_value_t = 0)]
        margin_top: usize,
        #[arg(long, default_value_t = 0)]
        margin_right: usize,
        #[arg(long, default_value_t = 0)]
        margin_bottom: usize,
        #[arg(long, default_value_t = 0)]
        margin_left: usize,
        #[arg(long, default_value = "bottum")]
        num_order: String,
    },
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Train {
            input,
            method,
            colormodel,
            model_out,
            seed,
        } => {
            let cfg = TrainingConfig {
                path_training: input,
                method: ClassifierMethod::from_str_ci(&method)?,
                colormodel: ColorModel::from_str_ci(&colormodel)?,
                transform: PixelTransform::None,
                model_out,
                seed,
            };
            let res = train_folder(&cfg)?;
            println!("{}", serde_json::to_string_pretty(&res)?);
        }
        Commands::Analyse {
            model,
            images,
            output,
            leaf_area_min,
            leaf_border,
            lesion_border,
            lesion_area_min,
            lesion_area_max,
            lesion_eccentricity_min,
            lesion_eccentricity_max,
            lesion_color_border,
            lesion_color_bodies,
            leaf_color_border,
            leaf_color_bodies,
            blur_diameter,
            watershed_leaf_ext,
            watershed_lesion_ext,
            out_position,
            threads,
        } => {
            let cfg = AnalysisConfig {
                model_path: model,
                path_images: images,
                path_result: output,
                file_images: None,
                leaf_area_min,
                leaf_border,
                lesion_border,
                lesion_area_min,
                lesion_area_max,
                lesion_eccentricity_min,
                lesion_eccentricity_max,
                lesion_color_border,
                lesion_color_bodies,
                leaf_color_border,
                leaf_color_bodies,
                blur_diameter,
                watershed_leaf_ext,
                watershed_lesion_ext,
                out_position,
                parallel_threads: threads,
            };
            let res = analyse_images(&cfg)?;
            println!("{}", serde_json::to_string_pretty(&res)?);
        }
        Commands::Resize { input, factor } => {
            let out = resize_image_directory(&input, factor)?;
            println!("Resized images written to: {}", out.display());
        }
        Commands::Split {
            input,
            vertical,
            horizontal,
            margin_top,
            margin_right,
            margin_bottom,
            margin_left,
            num_order,
        } => {
            let cfg = SplitConfig {
                split_vertical: vertical,
                split_horizontal: horizontal,
                margin_top,
                margin_right,
                margin_bottom,
                margin_left,
                num_order,
            };
            let out = split_images(&input, &cfg)?;
            println!("Split images written to: {}", out.display());
        }
    }
    Ok(())
}
