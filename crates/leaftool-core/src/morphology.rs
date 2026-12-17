use crate::image_io::RgbImageF64;
use std::collections::VecDeque;

/// 盘形结构元素偏移列表（精确匹配 `EBImage::makeBrush(size, shape="disc")`）
#[derive(Debug, Clone)]
pub struct DiscBrush {
    pub size: usize,
    pub offsets: Vec<(isize, isize)>,
}

impl DiscBrush {
    pub fn new(size: usize) -> Self {
        let size = if size == 0 {
            1
        } else if size % 2 == 0 {
            size + 1
        } else {
            size
        };
        let r = (size / 2) as isize;
        let thresh = (size as f64 / 2.0).powi(2);
        let mut offsets = Vec::new();
        for dy in -r..=r {
            for dx in -r..=r {
                if ((dx * dx + dy * dy) as f64) <= thresh {
                    offsets.push((dx, dy));
                }
            }
        }
        Self { size, offsets }
    }
}

/// 二值膨胀（忽略越界核位置，精确匹配 `EBImage::dilate`）
pub fn dilate_binary(mask: &[u8], width: usize, height: usize, brush: &DiscBrush) -> Vec<u8> {
    if brush.size <= 1 {
        return mask.to_vec();
    }
    let mut out = vec![0u8; width * height];
    let w = width as isize;
    let h = height as isize;
    for y in 0..height {
        let yi = y as isize;
        for x in 0..width {
            if mask[x + y * width] == 0 {
                continue;
            }
            let xi = x as isize;
            for &(dx, dy) in &brush.offsets {
                let nx = xi + dx;
                let ny = yi + dy;
                if nx >= 0 && nx < w && ny >= 0 && ny < h {
                    out[nx as usize + ny as usize * width] = 1;
                }
            }
        }
    }
    out
}

/// 二值腐蚀（忽略越界核位置，精确匹配 `EBImage::erode`：全 1 矩阵腐蚀仍为全 1）
pub fn erode_binary(mask: &[u8], width: usize, height: usize, brush: &DiscBrush) -> Vec<u8> {
    if brush.size <= 1 {
        return mask.to_vec();
    }
    let mut out = vec![0u8; width * height];
    let w = width as isize;
    let h = height as isize;
    for y in 0..height {
        let yi = y as isize;
        for x in 0..width {
            if mask[x + y * width] == 0 {
                continue;
            }
            let xi = x as isize;
            let mut keep = true;
            for &(dx, dy) in &brush.offsets {
                let nx = xi + dx;
                let ny = yi + dy;
                if nx >= 0 && nx < w && ny >= 0 && ny < h {
                    if mask[nx as usize + ny as usize * width] == 0 {
                        keep = false;
                        break;
                    }
                }
            }
            if keep {
                out[x + y * width] = 1;
            }
        }
    }
    out
}

/// 填充二值掩膜内部孔洞（从图像四条边界做 4 连通背景泛洪，精确匹配 `EBImage::fillHull`）
pub fn fill_hull(mask: &[u8], width: usize, height: usize) -> Vec<u8> {
    let n = width * height;
    if n == 0 {
        return Vec::new();
    }
    let mut visited = vec![false; n];
    let mut queue = VecDeque::new();

    let push_if_bg = |x: usize, y: usize, visited: &mut [bool], queue: &mut VecDeque<(usize, usize)>| {
        let idx = x + y * width;
        if mask[idx] == 0 && !visited[idx] {
            visited[idx] = true;
            queue.push_back((x, y));
        }
    };

    for x in 0..width {
        push_if_bg(x, 0, &mut visited, &mut queue);
        if height > 1 {
            push_if_bg(x, height - 1, &mut visited, &mut queue);
        }
    }
    for y in 1..height.saturating_sub(1) {
        push_if_bg(0, y, &mut visited, &mut queue);
        if width > 1 {
            push_if_bg(width - 1, y, &mut visited, &mut queue);
        }
    }

    while let Some((x, y)) = queue.pop_front() {
        if x > 0 {
            push_if_bg(x - 1, y, &mut visited, &mut queue);
        }
        if x + 1 < width {
            push_if_bg(x + 1, y, &mut visited, &mut queue);
        }
        if y > 0 {
            push_if_bg(x, y - 1, &mut visited, &mut queue);
        }
        if y + 1 < height {
            push_if_bg(x, y + 1, &mut visited, &mut queue);
        }
    }

    let mut out = vec![1u8; n];
    for i in 0..n {
        if visited[i] {
            out[i] = 0;
        }
    }
    out
}

/// 4 连通域标记（按 x + y * width 扫描顺序，精确匹配 `EBImage::bwlabel`）
pub fn bwlabel(mask: &[u8], width: usize, height: usize) -> Vec<u32> {
    let n = width * height;
    let mut labels = vec![0u32; n];
    let mut parent: Vec<u32> = vec![0];

    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            parent[x as usize] = parent[parent[x as usize] as usize];
            x = parent[x as usize];
        }
        x
    }

    fn union(parent: &mut [u32], a: u32, b: u32) -> u32 {
        let ra = find(parent, a);
        let rb = find(parent, b);
        if ra == rb {
            ra
        } else if ra < rb {
            parent[rb as usize] = ra;
            ra
        } else {
            parent[ra as usize] = rb;
            rb
        }
    }

    for y in 0..height {
        for x in 0..width {
            let idx = x + y * width;
            if mask[idx] == 0 {
                continue;
            }
            let left = if x > 0 { labels[idx - 1] } else { 0 };
            let up = if y > 0 { labels[idx - width] } else { 0 };
            match (left, up) {
                (0, 0) => {
                    let next = parent.len() as u32;
                    parent.push(next);
                    labels[idx] = next;
                }
                (l, 0) => labels[idx] = l,
                (0, u) => labels[idx] = u,
                (l, u) => {
                    labels[idx] = union(&mut parent, l, u);
                }
            }
        }
    }

    // 压缩为连续编号 1..=K（按首次出现顺序）
    let mut remap = vec![0u32; parent.len()];
    let mut next_id = 0u32;
    for lbl in &mut labels {
        if *lbl != 0 {
            let r = find(&mut parent, *lbl) as usize;
            if remap[r] == 0 {
                next_id += 1;
                remap[r] = next_id;
            }
            *lbl = remap[r];
        }
    }
    labels
}

/// 精确 2D 欧氏距离变换（Meijster O(W*H) 算法，精确匹配 `EBImage::distmap(..., metric="euclidean")`）
pub fn distmap_euclidean(mask: &[u8], width: usize, height: usize) -> Vec<f64> {
    let n = width * height;
    if n == 0 {
        return Vec::new();
    }
    let inf = (width + height) as i64;
    let mut g = vec![0i64; n];

    // 第一阶段：逐列计算垂直方向到最近 0 像素的距离（图像边界视为外侧紧邻 0）
    for x in 0..width {
        g[x] = if mask[x] == 0 { 0 } else { 1 };
        for y in 1..height {
            let idx = x + y * width;
            g[idx] = if mask[idx] == 0 { 0 } else { g[idx - width] + 1 };
        }
        // 底部边界也视为外侧紧邻 0
        let last = x + (height - 1) * width;
        if mask[last] != 0 && g[last] > 1 {
            g[last] = 1;
        }
        for y in (0..height.saturating_sub(1)).rev() {
            let idx = x + y * width;
            let below = g[idx + width] + 1;
            if below < g[idx] {
                g[idx] = below;
            }
        }
    }

    // 第二阶段：逐行用下包络求精确欧氏距离（含左右边界虚拟 0）
    let mut dist = vec![0.0f64; n];
    let mut s = vec![0isize; width + 2];
    let mut t = vec![0isize; width + 2];

    let f_val = |x_idx: isize, i_idx: isize, row_g: &[i64], w: isize| -> i64 {
        let gi = if i_idx < 0 || i_idx >= w { 0 } else { row_g[i_idx as usize] };
        let dx = (x_idx - i_idx) as i64;
        dx * dx + gi * gi
    };

    let sep = |i: isize, u: isize, row_g: &[i64], w: isize| -> isize {
        let gi = if i < 0 || i >= w { 0 } else { row_g[i as usize] };
        let gu = if u < 0 || u >= w { 0 } else { row_g[u as usize] };
        let num = (u as i64 * u as i64 - i as i64 * i as i64 + gu * gu - gi * gi) as f64;
        let den = (2 * (u - i)) as f64;
        (num / den).floor() as isize
    };

    let w_isize = width as isize;
    let mut row_g = vec![0i64; width];
    for y in 0..height {
        let off = y * width;
        row_g.copy_from_slice(&g[off..off + width]);
        let _ = inf;
        let mut q: usize = 0;
        s[0] = -1; // 左边界虚拟 0
        t[0] = -1;
        for u in 0..=w_isize {
            // u = w_isize 为右边界虚拟 0
            while q > 0 && f_val(t[q], s[q], &row_g, w_isize) > f_val(t[q], u, &row_g, w_isize) {
                q -= 1;
            }
            if q == 0 && f_val(t[0], s[0], &row_g, w_isize) > f_val(t[0], u, &row_g, w_isize) {
                s[0] = u;
            } else {
                let w_sep = 1 + sep(s[q], u, &row_g, w_isize);
                if w_sep <= w_isize {
                    q += 1;
                    s[q] = u;
                    t[q] = w_sep;
                }
            }
        }
        let mut q_idx = q;
        for x in (0..width).rev() {
            let xi = x as isize;
            while q_idx > 0 && xi < t[q_idx] {
                q_idx -= 1;
            }
            let d2 = f_val(xi, s[q_idx], &row_g, w_isize);
            dist[off + x] = (d2 as f64).sqrt();
        }
    }
    dist
}

/// 复刻 `EBImage::watershed(x, tolerance, ext)`（参考 EBImage `watershed.cpp` 降序泛洪与峰高差合并）
pub fn watershed(
    dist: &[f64],
    width: usize,
    height: usize,
    tolerance: f64,
    ext: usize,
) -> Vec<u32> {
    let n = width * height;
    if n == 0 {
        return Vec::new();
    }
    let ext_i = ext.max(1) as isize;
    let w_i = width as isize;
    let h_i = height as isize;

    // 收集所有前景像素 (dist > 0) 并按距离值降序排序（同值按像素索引升序保持确定性）
    let mut order: Vec<usize> = (0..n).filter(|&i| dist[i] > 0.0).collect();
    order.sort_unstable_by(|&a, &b| {
        dist[b]
            .partial_cmp(&dist[a])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.cmp(&b))
    });

    let mut labels = vec![0u32; n];
    // 每个盆地（1-based index）的峰值高度与并查集父节点
    let mut parent: Vec<u32> = vec![0];
    let mut peak: Vec<f64> = vec![0.0];

    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            parent[x as usize] = parent[parent[x as usize] as usize];
            x = parent[x as usize];
        }
        x
    }

    let mut neigh_roots: Vec<u32> = Vec::with_capacity(16);

    for &idx in &order {
        let val = dist[idx];
        let x = (idx % width) as isize;
        let y = (idx / width) as isize;

        neigh_roots.clear();
        let y0 = (y - ext_i).max(0);
        let y1 = (y + ext_i).min(h_i - 1);
        let x0 = (x - ext_i).max(0);
        let x1 = (x + ext_i).min(w_i - 1);

        for ny in y0..=y1 {
            let row_off = ny as usize * width;
            for nx in x0..=x1 {
                let nlbl = labels[row_off + nx as usize];
                if nlbl != 0 {
                    let root = find(&mut parent, nlbl);
                    if !neigh_roots.contains(&root) {
                        neigh_roots.push(root);
                    }
                }
            }
        }

        if neigh_roots.is_empty() {
            // 新局部极大值 -> 新盆地
            let new_id = parent.len() as u32;
            parent.push(new_id);
            peak.push(val);
            labels[idx] = new_id;
        } else if neigh_roots.len() == 1 {
            labels[idx] = neigh_roots[0];
        } else {
            // 多个相邻盆地：找出最高峰盆地，将与当前高度差 < tolerance 的较矮盆地并入最高盆地
            let mut max_root = neigh_roots[0];
            let mut max_peak = peak[max_root as usize];
            for &r in &neigh_roots[1..] {
                let pr = peak[r as usize];
                if pr > max_peak || (pr == max_peak && r < max_root) {
                    max_peak = pr;
                    max_root = r;
                }
            }
            for &r in &neigh_roots {
                if r != max_root && (peak[r as usize] - val) < tolerance {
                    parent[r as usize] = max_root;
                }
            }
            labels[idx] = max_root;
        }
    }

    // 压缩并按首次扫描顺序重编号为 1..=K
    let mut remap = vec![0u32; parent.len()];
    let mut next_id = 0u32;
    for lbl in &mut labels {
        if *lbl != 0 {
            let r = find(&mut parent, *lbl) as usize;
            if remap[r] == 0 {
                next_id += 1;
                remap[r] = next_id;
            }
            *lbl = remap[r];
        }
    }
    labels
}

/// RGB 分通道中值滤波（窗口 `(2*radius+1) x (2*radius+1)`，边缘夹紧，匹配 `EBImage::medianFilter`）
pub fn median_filter_rgb(img: &RgbImageF64, radius: usize) -> RgbImageF64 {
    if radius == 0 {
        return img.clone();
    }
    let mut out = RgbImageF64::new(img.width, img.height);
    out.r = median_filter_channel(&img.r, img.width, img.height, radius);
    out.g = median_filter_channel(&img.g, img.width, img.height, radius);
    out.b = median_filter_channel(&img.b, img.width, img.height, radius);
    out
}

fn median_filter_channel(src: &[f64], width: usize, height: usize, radius: usize) -> Vec<f64> {
    let win = (2 * radius + 1) * (2 * radius + 1);
    let mid = win / 2;
    let r = radius as isize;
    let w_i = width as isize;
    let h_i = height as isize;
    let mut out = vec![0.0f64; width * height];
    let mut buf = vec![0.0f64; win];

    for y in 0..height {
        let yi = y as isize;
        for x in 0..width {
            let xi = x as isize;
            let mut k = 0usize;
            for dy in -r..=r {
                let ny = (yi + dy).clamp(0, h_i - 1) as usize;
                let row_off = ny * width;
                for dx in -r..=r {
                    let nx = (xi + dx).clamp(0, w_i - 1) as usize;
                    buf[k] = src[row_off + nx];
                    k += 1;
                }
            }
            buf.select_nth_unstable_by(mid, |a, b| {
                a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal)
            });
            out[x + y * width] = buf[mid];
        }
    }
    out
}
