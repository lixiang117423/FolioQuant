fn main() {
    println!("cargo:rerun-if-changed=vendor/libsvm/svm.cpp");
    println!("cargo:rerun-if-changed=vendor/libsvm/svm.h");

    cc::Build::new()
        .cpp(true)
        .file("vendor/libsvm/svm.cpp")
        .include("vendor/libsvm")
        .opt_level(3)
        .warnings(false)
        .compile("libsvm");
}
