// 행성 텍스처를 2D canvas로 직접 그려서 만든다.
// 이미지 파일을 쓰지 않으므로 file://로 열어도 CORS 문제가 없다.
// 크기는 모두 2의 거듭제곱(512x256)이라 mipmap을 쓸 수 있다.

const TEX_W = 512;
const TEX_H = 256;

// 시드 고정 난수 (매번 같은 무늬가 나오도록)
function makeRandom(seed) {
    return function () {
        seed |= 0; seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function newCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
}

// 좌우 경계(경도 0/360도)에서 이어지도록 원을 양쪽에 한 번 더 그린다
function wrapCircle(ctx, x, y, r) {
    for (const dx of [-TEX_W, 0, TEX_W]) {
        ctx.beginPath();
        ctx.arc(x + dx, y, r, 0, 2 * Math.PI);
        ctx.fill();
    }
}

function blotches(ctx, rand, count, colors, rMin, rMax, alpha) {
    ctx.globalAlpha = alpha;
    for (let i = 0; i < count; i++) {
        ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
        wrapCircle(ctx, rand() * TEX_W, rand() * TEX_H, rMin + rand() * (rMax - rMin));
    }
    ctx.globalAlpha = 1.0;
}

// 가로 줄무늬 (목성, 토성, 금성)
function bands(ctx, rand, colors, count) {
    let y = 0;
    while (y < TEX_H) {
        const h = 4 + rand() * (TEX_H / count);
        ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
        ctx.fillRect(0, y, TEX_W, h + 1);
        y += h;
    }
    // 경계를 부드럽게
    ctx.globalAlpha = 0.25;
    for (let i = 0; i < 6; i++) ctx.drawImage(ctx.canvas, 0, (rand() - 0.5) * 6);
    ctx.globalAlpha = 1.0;
}

function craters(ctx, rand, count, dark, light) {
    for (let i = 0; i < count; i++) {
        const x = rand() * TEX_W, y = rand() * TEX_H, r = 2 + rand() * 10;
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = dark;
        wrapCircle(ctx, x, y, r);
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = light;
        wrapCircle(ctx, x - r * 0.25, y - r * 0.25, r * 0.6);
    }
    ctx.globalAlpha = 1.0;
}

function polarCaps(ctx, size) {
    for (const [y0, y1] of [[0, size], [TEX_H, TEX_H - size]]) {
        const g = ctx.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, "rgba(255,255,255,0.95)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, Math.min(y0, y1), TEX_W, size);
    }
}

const TEXTURE_PAINTERS = {
    sun(ctx, rand) {
        ctx.fillStyle = "#ffb52e";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        blotches(ctx, rand, 900, ["#ffd75e", "#ff8c1a", "#fff0a0"], 2, 12, 0.35);
    },
    mercury(ctx, rand) {
        ctx.fillStyle = "#8c8680";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        blotches(ctx, rand, 300, ["#77716b", "#a39d96"], 5, 25, 0.3);
        craters(ctx, rand, 250, "#4e4a46", "#bdb7b0");
    },
    venus(ctx, rand) {
        bands(ctx, rand, ["#e8cf96", "#d9b877", "#f0dcae", "#c9a566"], 18);
        blotches(ctx, rand, 300, ["#f5e3b8", "#c99f5c"], 6, 30, 0.15);
    },
    earth(ctx, rand) {
        ctx.fillStyle = "#1c4f9a";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        // 대륙: 중심점 몇 개 주변에 얼룩을 모아 찍는다
        for (let c = 0; c < 7; c++) {
            const cx = rand() * TEX_W, cy = TEX_H * (0.2 + rand() * 0.6);
            for (let i = 0; i < 60; i++) {
                ctx.fillStyle = rand() < 0.7 ? "#3f7d3a" : "#8a7a4a";
                wrapCircle(ctx, cx + (rand() - 0.5) * 120, cy + (rand() - 0.5) * 70, 4 + rand() * 14);
            }
        }
        polarCaps(ctx, 26);
        blotches(ctx, rand, 250, ["#ffffff"], 4, 18, 0.18);   // 구름
    },
    earth_night(ctx, rand) {
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        // 폴백용 간단한 도시 불빛 군집
        for (let c = 0; c < 14; c++) {
            const cx = rand() * TEX_W, cy = TEX_H * (0.2 + rand() * 0.6);
            for (let i = 0; i < 45; i++) {
                ctx.fillStyle = rand() < 0.7 ? "#ffbe55" : "#ffe6a3";
                ctx.globalAlpha = 0.25 + rand() * 0.75;
                wrapCircle(ctx, cx + (rand() - 0.5) * 65, cy + (rand() - 0.5) * 35, 0.8 + rand() * 1.6);
            }
        }
        ctx.globalAlpha = 1.0;
    },
    moon(ctx, rand) {
        ctx.fillStyle = "#a8a6a2";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        blotches(ctx, rand, 40, ["#6f6d69"], 20, 50, 0.35);   // 바다
        craters(ctx, rand, 200, "#5d5b58", "#cfccc7");
    },
    mars(ctx, rand) {
        ctx.fillStyle = "#c1562e";
        ctx.fillRect(0, 0, TEX_W, TEX_H);
        blotches(ctx, rand, 400, ["#8e3a1e", "#d9773f", "#a54724"], 5, 28, 0.3);
        polarCaps(ctx, 14);
    },
    jupiter(ctx, rand) {
        bands(ctx, rand, ["#d8b48a", "#b98a5e", "#efe0c8", "#a8754b", "#e4c9a2"], 22);
        // 대적점
        ctx.fillStyle = "#b5523a";
        ctx.beginPath();
        ctx.ellipse(TEX_W * 0.3, TEX_H * 0.65, 26, 14, 0, 0, 2 * Math.PI);
        ctx.fill();
    },
    saturn(ctx, rand) {
        bands(ctx, rand, ["#e3cf9f", "#d1b67f", "#efe2bd", "#c4a670"], 16);
    },
};

// 토성 고리: 가로(s) 방향이 고리의 반지름 방향. 알파로 틈을 표현한다.
function paintRing() {
    const c = newCanvas(256, 4);
    const ctx = c.getContext("2d");
    const rand = makeRandom(7);
    for (let x = 0; x < 256; x++) {
        let a = 0.35 + rand() * 0.5;
        if (x > 150 && x < 162) a = 0.05;   // 카시니 간극
        const b = 170 + Math.floor(rand() * 60);
        ctx.fillStyle = `rgba(${b},${b - 20},${b - 60},${a})`;
        ctx.fillRect(x, 0, 1, 4);
    }
    return c;
}

// 태양 코로나 글로우: 중심에서 바깥으로 퍼지는 방사형 빛 + 미세한 코로나 광선
function paintCorona() {
    const size = 256;
    const c = newCanvas(size, size);
    const ctx = c.getContext("2d");
    const cx = size / 2, cy = size / 2;

    const g = ctx.createRadialGradient(cx, cy, size * 0.14, cx, cy, size * 0.5);
    g.addColorStop(0.0, "rgba(255, 250, 225, 1.0)");
    g.addColorStop(0.22, "rgba(255, 210, 120, 0.85)");
    g.addColorStop(0.45, "rgba(255, 145, 45, 0.35)");
    g.addColorStop(0.75, "rgba(255, 100, 20, 0.08)");
    g.addColorStop(1.0, "rgba(255, 80, 0, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    // 개기일식 시 돋보이는 방사형 코로나 스트리머
    const rand = makeRandom(19);
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 36; i++) {
        const angle = (i / 36) * Math.PI * 2 + (rand() - 0.5) * 0.12;
        const len = size * (0.34 + rand() * 0.15);
        const w = 0.04 + rand() * 0.05;
        ctx.save();
        ctx.rotate(angle);
        const sg = ctx.createLinearGradient(size * 0.12, 0, len, 0);
        sg.addColorStop(0.0, "rgba(255, 240, 200, 0.22)");
        sg.addColorStop(1.0, "rgba(255, 180, 90, 0.0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(size * 0.12, -len * w);
        ctx.lineTo(len, 0);
        ctx.lineTo(size * 0.12, len * w);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }
    ctx.restore();
    return c;
}

function paintTexture(name) {
    if (name === "ring") return paintRing();
    if (name === "corona") return paintCorona();
    const c = newCanvas(TEX_W, TEX_H);
    const ctx = c.getContext("2d");
    TEXTURE_PAINTERS[name](ctx, makeRandom(name.length * 1000 + name.charCodeAt(0)));
    return c;
}
