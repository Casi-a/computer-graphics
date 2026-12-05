"use strict";

let canvas;
let gl;

// 셰이더 프로그램 (메인 / Shadow Map 생성 / Shadow Map 미리보기)
let program, shadowProgram, debugProgram;

// 메인 셰이더 uniform & attribute 위치
let modelViewLoc, projectionLoc, normalMatrixLoc, lightMVPLoc;
let modeLoc, colorLoc, skyZenithLoc, skyHorizonLoc, lightPosLoc;
let shininessLoc, starAlphaLoc;
let highlightLoc, receiveShadowLoc, hasNightLoc, atmosphereLoc, bloodMoonLoc;
let vPosition, vTexCoord;

// Shadow / Debug 셰이더 위치
let shadowPosLoc, shadowLightMVPLoc;
let debugPosLoc;

// 메시
let sphereMesh, orbitMesh, ringMesh, starMesh, quadMesh, debugQuadMesh;
let skyDomeMesh, farMountainMesh, nearMountainMesh;

// 변환 행렬
let projectionMatrix;
let viewMatrix;
let lightVP = mat4();
let modelMatrix = mat4();
const stack = [];

// 카메라 (구면 좌표 궤도 모드 / 지구 표면 1인칭 모드)
const DEFAULT_CAMERA = { azimuth: 30, elevation: 25, distance: 50 };
const camera = {
    mode: "orbit",
    ...DEFAULT_CAMERA,
    target: vec3(0, 0, 0),
    eye: vec3(0, 0, 50),
    fov: 45,
    targetFov: 45,
};
let cameraGoal = null;

// 지구 표면 1인칭 관측자 상태 (지구 위도/태양 경도 + 360° 시선)
// lon=0: 정오(태양 직하), lon=+90: 오후 6시(일몰), lon=±180: 자정, lon=-90: 오전 6시(일출)
const observer = {
    lat: 0,
    lon: 58,
    yaw: 270,      // 0: 북(N), 90: 동(E), 180: 남(S), 270: 서(W)
    pitch: 16,
    up: vec3(-1, 0, 0),
    east: vec3(0, 0, 1),
    north: vec3(0, 1, 0),
};

// 키보드 입력 상태 (WASD / 방향키)
const keys = {};

// 상태
let timeScale = 1.0;
let paused = false;
let showOrbits = true;
let followSelected = false;
let showShadowMap = false;
let selected = null;
let activePreset = null;
let picking = false;

// 오프스크린 프레임버퍼 (Picking / Shadow Map)
let pickFramebuffer, pickTexture, pickDepth;
let shadowFramebuffer, shadowTexture, shadowDepth;
const SHADOW_SIZE = 1024;

const MODE_LIT = 0, MODE_EMISSIVE = 1, MODE_FLAT = 2, MODE_PICK = 3, MODE_STAR = 4, MODE_SKY = 5;

//----------------------------------------------------------------------------
// 장면 그래프
//
// 각 노드는 부모 기준으로 orbitRadius만큼 떨어져 orbitAngle만큼 공전한다.
// 자식은 부모의 공전 변환만 물려받고, 자전(spin)과 자전축 기울기(tilt)는 물려받지 않는다.

const bodies = [];   // picking ID 조회용 (id = 인덱스 + 1)

function body(def) {
    def.id = bodies.length + 1;
    def.orbitAngle = def.orbitRadius > 0 ? Math.random() * 360 : 0;
    def.spinAngle = 0;
    def.tilt = def.tilt || 0;
    def.shininess = def.shininess || 20;
    def.children = def.children || [];
    def.worldPos = vec3(0, 0, 0);
    def.bodyMatrix = mat4();
    bodies.push(def);
    return def;
}

const moon = body({
    name: "달", texture: "moon", file: "textures/moon.jpg",
    radius: 0.285, orbitRadius: 2.0, orbitPeriod: 2.5, spinPeriod: 2.5,   // 동주기 자전
    surfaceRadius: 0.273, surfaceOrbitRadius: 14.0,
    info: { "반지름": "1,737 km", "공전 주기": "27.3일", "자전 주기": "27.3일 (공전과 같음)" },
});

const earth = body({
    name: "지구", texture: "earth", file: "textures/earth.jpg",
    nightFile: "textures/earth_night.jpg", atmosphere: true, shininess: 40,
    radius: 1.0, orbitRadius: 11, orbitPeriod: 10, spinPeriod: 2, tilt: 23.4,
    surfaceRadius: 1.0, surfaceOrbitRadius: 120.0,
    info: { "반지름": "6,371 km", "공전 주기": "365.25일", "자전 주기": "1일", "자전축 기울기": "23.4°" },
    children: [moon],
});

const saturn = body({
    name: "토성", texture: "saturn", file: "textures/saturn.jpg",
    ring: true, ringFile: "textures/saturn_ring.png", shininess: 8,
    radius: 1.6, orbitRadius: 27, orbitPeriod: 60, spinPeriod: 0.9, tilt: 26.7,
    surfaceRadius: 0.45, surfaceOrbitRadius: 430.0,
    info: { "반지름": "58,232 km", "공전 주기": "29.46년", "자전 주기": "10.7시간" },
});

const sun = body({
    name: "태양", texture: "sun", file: "textures/sun.jpg", emissive: true,
    radius: 2.15, orbitRadius: 0, orbitPeriod: 0, spinPeriod: 25,
    surfaceRadius: 2.33, surfaceOrbitRadius: 0,
    info: { "반지름": "696,340 km", "자전 주기": "약 25일 (적도)", "분류": "G형 주계열성" },
    children: [
        body({
            name: "수성", texture: "mercury", file: "textures/mercury.jpg",
            radius: 0.4, orbitRadius: 5.5, orbitPeriod: 4, spinPeriod: 30,
            surfaceRadius: 0.06, surfaceOrbitRadius: 46.0,
            info: { "반지름": "2,440 km", "공전 주기": "88일", "자전 주기": "59일" },
        }),
        body({
            name: "금성", texture: "venus", file: "textures/venus.jpg",
            radius: 0.9, orbitRadius: 8, orbitPeriod: 7, spinPeriod: -40,
            surfaceRadius: 0.14, surfaceOrbitRadius: 86.0,
            info: { "반지름": "6,052 km", "공전 주기": "225일", "자전 주기": "243일 (역방향)" },
        }),
        earth,
        body({
            name: "화성", texture: "mars", file: "textures/mars.jpg",
            radius: 0.55, orbitRadius: 14.5, orbitPeriod: 16, spinPeriod: 2.1, tilt: 25,
            surfaceRadius: 0.09, surfaceOrbitRadius: 182.0,
            info: { "반지름": "3,390 km", "공전 주기": "687일", "자전 주기": "1.03일" },
        }),
        body({
            name: "목성", texture: "jupiter", file: "textures/jupiter.jpg", shininess: 8,
            radius: 2.0, orbitRadius: 20, orbitPeriod: 40, spinPeriod: 0.8, tilt: 3,
            surfaceRadius: 0.55, surfaceOrbitRadius: 310.0,
            info: { "반지름": "69,911 km", "공전 주기": "11.86년", "자전 주기": "9.9시간" },
        }),
        saturn,
    ],
});

// 우주 궤도 모드(미니 태양계)와 지구 표면 1인칭 모드(현실적 거리·시지름)의 스케일을 분리
function getScale(node) {
    if (camera.mode === "surface") {
        return { radius: node.surfaceRadius, orbitRadius: node.surfaceOrbitRadius };
    }
    return { radius: node.radius, orbitRadius: node.orbitRadius };
}

//----------------------------------------------------------------------------

window.onload = function init() {
    canvas = document.getElementById("gl-canvas");
    gl = canvas.getContext("webgl");
    if (!gl) {
        alert("WebGL 사용 불가능");
        return;
    }

    gl.clearColor(0.0, 0.0, 0.0, 1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // 1. 메인 셰이더 프로그램
    program = initShaders(gl, "vertex-shader", "fragment-shader");
    gl.useProgram(program);

    vPosition = gl.getAttribLocation(program, "vPosition");
    vTexCoord = gl.getAttribLocation(program, "vTexCoord");

    modelViewLoc = gl.getUniformLocation(program, "uModelView");
    projectionLoc = gl.getUniformLocation(program, "uProjection");
    normalMatrixLoc = gl.getUniformLocation(program, "uNormalMatrix");
    lightMVPLoc = gl.getUniformLocation(program, "uLightMVP");
    modeLoc = gl.getUniformLocation(program, "uMode");
    colorLoc = gl.getUniformLocation(program, "uColor");
    skyZenithLoc = gl.getUniformLocation(program, "uSkyZenith");
    skyHorizonLoc = gl.getUniformLocation(program, "uSkyHorizon");
    lightPosLoc = gl.getUniformLocation(program, "uLightPos");
    shininessLoc = gl.getUniformLocation(program, "uShininess");
    starAlphaLoc = gl.getUniformLocation(program, "uStarAlpha");
    highlightLoc = gl.getUniformLocation(program, "uHighlight");
    receiveShadowLoc = gl.getUniformLocation(program, "uReceiveShadow");
    hasNightLoc = gl.getUniformLocation(program, "uHasNight");
    atmosphereLoc = gl.getUniformLocation(program, "uAtmosphere");
    bloodMoonLoc = gl.getUniformLocation(program, "uBloodMoon");
    gl.uniform1i(gl.getUniformLocation(program, "uTexture"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "uNightTexture"), 1);
    gl.uniform1i(gl.getUniformLocation(program, "uShadowMap"), 2);

    // 2. Shadow Map 생성 셰이더 프로그램
    shadowProgram = initShaders(gl, "shadow-vertex-shader", "shadow-fragment-shader");
    shadowPosLoc = gl.getAttribLocation(shadowProgram, "vPosition");
    shadowLightMVPLoc = gl.getUniformLocation(shadowProgram, "uLightMVP");

    // 3. Shadow Map 미리보기 셰이더 프로그램
    debugProgram = initShaders(gl, "debug-vertex-shader", "debug-fragment-shader");
    debugPosLoc = gl.getAttribLocation(debugProgram, "vPosition");
    gl.useProgram(debugProgram);
    gl.uniform1i(gl.getUniformLocation(debugProgram, "uShadowMap"), 2);

    // 메시 생성
    sphereMesh = makeSphere(32, 64);
    orbitMesh = makeCircle(128);
    ringMesh = makeRing(128, 1.3, 2.3);
    starMesh = makeStars(2500);
    quadMesh = makeQuad();
    debugQuadMesh = makeDebugQuad();
    skyDomeMesh = makeSkyDome(24, 48);
    farMountainMesh = makeHorizonMesh(180, 0.095, 1.2);
    nearMountainMesh = makeHorizonMesh(180, 0.055, 3.7);

    // 텍스처 초기화 (절차적 폴백을 즉시 띄우고, 고해상도 2K 이미지가 로드되면 교체)
    for (const b of bodies) {
        b.tex = createTexture(paintTexture(b.texture), true);
        if (b.file) loadImageIntoTexture(b.tex, b.file, true);
    }
    earth.nightTex = createTexture(paintTexture("earth_night"), true);
    loadImageIntoTexture(earth.nightTex, earth.nightFile, true);

    saturn.ringTex = createTexture(paintTexture("ring"), false);
    loadImageIntoTexture(saturn.ringTex, saturn.ringFile, false);

    sun.coronaTex = createTexture(paintTexture("corona"), false);

    // 오프스크린 프레임버퍼 생성
    pickFramebuffer = gl.createFramebuffer();
    pickTexture = gl.createTexture();
    pickDepth = gl.createRenderbuffer();
    initShadowBuffer();

    setupEvents();
    resize();
    window.addEventListener("resize", resize);

    requestAnimationFrame(render);
};

//----------------------------------------------------------------------------
// 메시 & 텍스처 생성

function createMesh(positions, texCoords, indices, primitive) {
    const mesh = { primitive: primitive };

    mesh.posBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(positions), gl.STATIC_DRAW);

    mesh.texBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.texBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(texCoords), gl.STATIC_DRAW);

    if (indices) {
        mesh.indexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
        mesh.count = indices.length;
    } else {
        mesh.count = positions.length;
    }
    return mesh;
}

// 위도/경도로 나눈 단위 구. 텍스처 좌표는 (경도, 위도)를 [0,1]로 정규화한 값
function makeSphere(latBands, lonBands) {
    const positions = [], texCoords = [], indices = [];

    for (let i = 0; i <= latBands; i++) {
        const theta = i * Math.PI / latBands;
        for (let j = 0; j <= lonBands; j++) {
            const phi = j * 2 * Math.PI / lonBands;
            positions.push(vec3(
                Math.sin(theta) * Math.cos(phi),
                Math.cos(theta),
                -Math.sin(theta) * Math.sin(phi)
            ));
            texCoords.push(vec2(j / lonBands, i / latBands));
        }
    }

    for (let i = 0; i < latBands; i++) {
        for (let j = 0; j < lonBands; j++) {
            const first = i * (lonBands + 1) + j;
            const second = first + lonBands + 1;
            indices.push(first, second, first + 1);
            indices.push(second, second + 1, first + 1);
        }
    }

    return createMesh(positions, texCoords, indices, gl.TRIANGLES);
}

// 1인칭 하늘돔: 단위 구에 고도(y)를 텍스처 v 좌표(0=지평선, 1=천정)로 담아 보낸다
function makeSkyDome(latBands, lonBands) {
    const positions = [], texCoords = [], indices = [];
    for (let i = 0; i <= latBands; i++) {
        const theta = i * Math.PI / latBands;
        const y = Math.cos(theta), s = Math.sin(theta);
        for (let j = 0; j <= lonBands; j++) {
            const phi = j * 2 * Math.PI / lonBands;
            positions.push(vec3(s * Math.cos(phi), y, s * Math.sin(phi)));
            texCoords.push(vec2(0, Math.max(0, y)));
        }
    }
    for (let i = 0; i < latBands; i++) {
        for (let j = 0; j < lonBands; j++) {
            const a = i * (lonBands + 1) + j;
            const b = a + lonBands + 1;
            indices.push(a, a + 1, b);
            indices.push(b, a + 1, b + 1);
        }
    }
    return createMesh(positions, texCoords, indices, gl.TRIANGLES);
}

// 1인칭 지평선 산맥 실루엣 + 발밑 지표면 (지역 좌표: x=동, y=위, z=북)
function makeHorizonMesh(segments, maxHeight, phase) {
    const positions = [], texCoords = [];
    for (let i = 0; i <= segments; i++) {
        const a = i * 2 * Math.PI / segments;
        const c = Math.cos(a), s = Math.sin(a);
        // 다중 주파수 사인파로 자연스러운 산등성이 실루엣 생성
        const ridge = maxHeight * (
            0.35 +
            0.28 * Math.sin(3 * a + phase) +
            0.20 * Math.sin(7 * a - phase * 1.4) +
            0.12 * Math.sin(13 * a + phase * 2.1) +
            0.05 * Math.sin(23 * a - phase * 0.7)
        );
        const topY = Math.max(0.005, ridge);
        // 산등성이 꼭대기 -> 발밑(천저)까지 이어지는 실루엣 띠
        positions.push(vec3(c, topY, s));
        texCoords.push(vec2(0, 1));
        positions.push(vec3(0, -1.0, 0));
        texCoords.push(vec2(0, 0));
    }
    return createMesh(positions, texCoords, null, gl.TRIANGLE_STRIP);
}

// xz 평면 위의 단위 원 (궤도선)
function makeCircle(segments) {
    const positions = [], texCoords = [];
    for (let i = 0; i < segments; i++) {
        const a = i * 2 * Math.PI / segments;
        positions.push(vec3(Math.cos(a), 0, Math.sin(a)));
        texCoords.push(vec2(0, 0));
    }
    return createMesh(positions, texCoords, null, gl.LINE_LOOP);
}

// 토성 고리 (안쪽 반지름 ~ 바깥 반지름, 텍스처 s = 반지름 방향)
function makeRing(segments, inner, outer) {
    const positions = [], texCoords = [];
    for (let i = 0; i <= segments; i++) {
        const a = i * 2 * Math.PI / segments;
        const c = Math.cos(a), s = Math.sin(a);
        positions.push(vec3(inner * c, 0, inner * s));
        texCoords.push(vec2(0, 0.5));
        positions.push(vec3(outer * c, 0, outer * s));
        texCoords.push(vec2(1, 0.5));
    }
    return createMesh(positions, texCoords, null, gl.TRIANGLE_STRIP);
}

// 단위 구 표면에 고르게 흩어진 점 (배경 별). 텍스처 좌표 = (밝기, 크기)
function makeStars(count) {
    const positions = [], texCoords = [];
    const rand = makeRandom(42);
    for (let i = 0; i < count; i++) {
        const y = rand() * 2 - 1, a = rand() * 2 * Math.PI, r = Math.sqrt(1 - y * y);
        positions.push(vec3(r * Math.cos(a), y, r * Math.sin(a)));
        texCoords.push(vec2(0.3 + rand() * 0.7, rand() < 0.95 ? 0 : 1));
    }
    return createMesh(positions, texCoords, null, gl.POINTS);
}

// 태양 코로나 빌보드용 단위 사각형 (xy 평면)
function makeQuad() {
    const positions = [vec3(-1, -1, 0), vec3(1, -1, 0), vec3(-1, 1, 0), vec3(1, 1, 0)];
    const texCoords = [vec2(0, 0), vec2(1, 0), vec2(0, 1), vec2(1, 1)];
    return createMesh(positions, texCoords, null, gl.TRIANGLE_STRIP);
}

// Shadow Map 미리보기용 2D NDC 사각형
function makeDebugQuad() {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    return { posBuffer: buf, count: 4 };
}

function isPowerOfTwo(v) {
    return (v & (v - 1)) === 0;
}

function uploadTexture(texture, image, repeat) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const pot = isPowerOfTwo(image.width) && isPowerOfTwo(image.height);
    if (pot) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    } else {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function createTexture(image, repeat) {
    const texture = gl.createTexture();
    uploadTexture(texture, image, repeat);
    return texture;
}

function loadImageIntoTexture(texture, url, repeat) {
    const img = new Image();
    img.onload = function () { uploadTexture(texture, img, repeat); };
    img.onerror = function () {};
    img.src = url;
}

//----------------------------------------------------------------------------
// Shadow Map FBO 초기화 및 Pass 1 (지구-달 계 전용 광원 시점 깊이 렌더링)

function initShadowBuffer() {
    shadowTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, shadowTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW_SIZE, SHADOW_SIZE, 0,
                  gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    shadowDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, shadowDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW_SIZE, SHADOW_SIZE);

    shadowFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTexture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function renderShadowMap() {
    const dist = length(earth.worldPos);
    const lightView = lookAt(vec3(0, 0, 0), earth.worldPos, vec3(0, 1, 0));
    const lightProj = camera.mode === "surface"
        ? perspective(3.5, 1.0, dist - 16.0, dist + 16.0)
        : perspective(30, 1.0, dist - 3.2, dist + 3.2);
    lightVP = mult(lightProj, lightView);

    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFramebuffer);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.clearColor(1.0, 1.0, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(shadowProgram);
    gl.disableVertexAttribArray(vTexCoord);
    gl.enableVertexAttribArray(shadowPosLoc);

    gl.bindBuffer(gl.ARRAY_BUFFER, sphereMesh.posBuffer);
    gl.vertexAttribPointer(shadowPosLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereMesh.indexBuffer);

    // 지구와 달 모두 Shadow Caster로 그려 일식(달→지구)과 월식(지구→달)을 동시 지원
    for (const c of [earth, moon]) {
        gl.uniformMatrix4fv(shadowLightMVPLoc, false, flatten(mult(lightVP, c.bodyMatrix)));
        gl.drawElements(sphereMesh.primitive, sphereMesh.count, gl.UNSIGNED_SHORT, 0);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

//----------------------------------------------------------------------------
// 월드 좌표/행렬 선계산 (카메라·섀도우맵·장면의 1프레임 지연 방지)

function updateTransforms(node, parentMat) {
    const s = getScale(node);
    let m = parentMat;
    if (s.orbitRadius > 0) {
        m = mult(m, rotateY(node.orbitAngle));
        m = mult(m, translate(s.orbitRadius, 0, 0));
    }
    node.worldPos = vec3(m[0][3], m[1][3], m[2][3]);

    let bodyM = mult(m, rotateY(-node.orbitAngle));
    bodyM = mult(bodyM, rotateZ(node.tilt));
    if (node.ring) {
        node.ringMatrix = mult(bodyM, scalem(s.radius, s.radius, s.radius));
    }
    bodyM = mult(bodyM, rotateY(node.spinAngle));
    bodyM = mult(bodyM, scalem(s.radius, s.radius, s.radius));
    node.bodyMatrix = bodyM;

    for (const child of node.children) updateTransforms(child, m);
}

//----------------------------------------------------------------------------
// 1인칭 지구 표면 하늘색 & 지평선 계산

function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function lerpVec3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// 관측자 위치에서의 태양 고도와 실제 3D 일식 가림 비율로 하늘색·별 밝기를 계산
function computeSkyState() {
    const toSunVec = subtract(sun.worldPos, camera.eye);
    const toMoonVec = subtract(moon.worldPos, camera.eye);
    const sunDist = length(toSunVec);
    const moonDist = length(toMoonVec);
    const sunDir = scale(1 / sunDist, toSunVec);
    const moonDir = scale(1 / moonDist, toMoonVec);

    const sunAlt = dot(sunDir, observer.up);
    const sunAng = Math.asin(Math.min(1, getScale(sun).radius / sunDist));
    const moonAng = Math.asin(Math.min(1, getScale(moon).radius / moonDist));
    const sep = Math.acos(Math.max(-1, Math.min(1, dot(sunDir, moonDir))));

    // 실제 3D 시선 기준으로 달이 태양을 얼마나 가렸는지 (WASD로 걸어 나오면 자동으로 밝아짐)
    const eclipse = Math.max(0, Math.min(1, 1 - (sep - Math.abs(moonAng - sunAng)) / (sunAng + moonAng)));

    const rawDay = smoothstep(-0.08, 0.35, sunAlt);
    const day = rawDay * (1.0 - 0.94 * eclipse);
    const twilight = Math.min(0.85,
        Math.exp(-Math.pow((sunAlt - 0.03) / 0.14, 2)) * (1.0 - 0.4 * eclipse) +
        0.50 * eclipse * smoothstep(-0.05, 0.15, sunAlt)
    );

    const nightZenith = [0.008, 0.012, 0.032];
    const nightHorizon = [0.025, 0.038, 0.075];
    const dayZenith = [0.08, 0.26, 0.60];
    const dayHorizon = [0.38, 0.60, 0.86];
    const twilightHorizon = [0.76, 0.32, 0.12];

    const zenith = lerpVec3(nightZenith, dayZenith, day);
    const baseHorizon = lerpVec3(nightHorizon, dayHorizon, day);
    const horizon = lerpVec3(baseHorizon, twilightHorizon, twilight * 0.78);
    const starAlpha = Math.max(0, Math.min(1, 1.0 - day * 1.4));

    return { zenith, horizon, starAlpha, day, twilight };
}

function makeObserverMatrix(r) {
    const e = observer.east, u = observer.up, n = observer.north, p = camera.eye;
    return mat4(
        r * e[0], r * u[0], r * n[0], p[0],
        r * e[1], r * u[1], r * n[1], p[1],
        r * e[2], r * u[2], r * n[2], p[2],
        0, 0, 0, 1
    );
}

//----------------------------------------------------------------------------
// Pass 2: 메인 장면 그리기

function drawMesh(mesh) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuffer);
    gl.vertexAttribPointer(vPosition, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.texBuffer);
    gl.vertexAttribPointer(vTexCoord, 2, gl.FLOAT, false, 0, 0);

    if (mesh.indexBuffer) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
        gl.drawElements(mesh.primitive, mesh.count, gl.UNSIGNED_SHORT, 0);
    } else {
        gl.drawArrays(mesh.primitive, 0, mesh.count);
    }
}

function setModelView() {
    const modelView = mult(viewMatrix, modelMatrix);
    gl.uniformMatrix4fv(modelViewLoc, false, flatten(modelView));
    gl.uniformMatrix3fv(normalMatrixLoc, false, flatten(normalMatrix(modelView, true)));
    gl.uniformMatrix4fv(lightMVPLoc, false, flatten(mult(lightVP, modelMatrix)));
}

function drawBody(node) {
    // 1인칭 지구 표면 모드에서는 지구 구체 대신 발밑 지평선·산맥 실루엣을 그린다
    if (camera.mode === "surface" && node === earth && !picking) return;

    setModelView();

    if (picking) {
        gl.uniform1i(modeLoc, MODE_PICK);
        gl.uniform4fv(colorLoc, flatten(vec4(node.id / 255, 0, 0, 1)));
        gl.uniform1i(receiveShadowLoc, false);
        gl.uniform1i(hasNightLoc, false);
        gl.uniform1i(atmosphereLoc, false);
        gl.uniform1i(bloodMoonLoc, false);
    } else {
        const receiveShadow = (node === earth || node === moon);
        gl.uniform1i(modeLoc, node.emissive ? MODE_EMISSIVE : MODE_LIT);
        gl.uniform4fv(colorLoc, flatten(vec4(1, 1, 1, 1)));
        gl.uniform1f(shininessLoc, node.shininess);
        gl.uniform1i(highlightLoc, node === selected && camera.mode === "orbit" && !activePreset);
        gl.uniform1i(receiveShadowLoc, receiveShadow);
        gl.uniform1i(hasNightLoc, node === earth);
        gl.uniform1i(atmosphereLoc, Boolean(node.atmosphere));
        gl.uniform1i(bloodMoonLoc, node === moon);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, node.tex);
    }
    drawMesh(sphereMesh);
}

function drawOrbit(radius) {
    stack.push(modelMatrix);
    modelMatrix = mult(modelMatrix, scalem(radius, 1, radius));
    setModelView();
    gl.uniform1i(modeLoc, MODE_FLAT);
    gl.uniform4fv(colorLoc, flatten(vec4(0.25, 0.28, 0.36, 1)));
    gl.uniform1i(receiveShadowLoc, false);
    drawMesh(orbitMesh);
    modelMatrix = stack.pop();
}

// 장면 그래프를 깊이 우선으로 순회한다
function traverse(node) {
    const s = getScale(node);
    stack.push(modelMatrix);

    if (s.orbitRadius > 0) {
        if (showOrbits && !picking && camera.mode === "orbit") drawOrbit(s.orbitRadius);
        modelMatrix = mult(modelMatrix, rotateY(node.orbitAngle));
        modelMatrix = mult(modelMatrix, translate(s.orbitRadius, 0, 0));
    }

    stack.push(modelMatrix);
    modelMatrix = mult(modelMatrix, rotateY(-node.orbitAngle));
    modelMatrix = mult(modelMatrix, rotateZ(node.tilt));
    modelMatrix = mult(modelMatrix, rotateY(node.spinAngle));
    modelMatrix = mult(modelMatrix, scalem(s.radius, s.radius, s.radius));
    drawBody(node);
    modelMatrix = stack.pop();

    for (const child of node.children) traverse(child);

    modelMatrix = stack.pop();
}

function drawSkyDome(sky) {
    modelMatrix = makeObserverMatrix(2.0);
    setModelView();
    gl.uniform1i(modeLoc, MODE_SKY);
    gl.uniform3fv(skyZenithLoc, sky.zenith);
    gl.uniform3fv(skyHorizonLoc, sky.horizon);
    gl.depthMask(false);
    drawMesh(skyDomeMesh);
    gl.depthMask(true);
}

function drawStars(alpha) {
    if (alpha <= 0.01) return;
    const r = camera.mode === "surface" ? 1200 : 400;
    modelMatrix = scalem(r, r, r);
    setModelView();
    gl.uniform1i(modeLoc, MODE_STAR);
    gl.uniform1f(starAlphaLoc, alpha);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    drawMesh(starMesh);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
}

// 태양 코로나: 카메라 정면 빌보드 (가산 블렌딩 + 깊이 테스트로 달이 태양만 가리고 코로나 노출)
function drawCorona() {
    const r = getScale(sun).radius * 2.4;
    modelMatrix = mat4(
        r * viewMatrix[0][0], r * viewMatrix[1][0], r * viewMatrix[2][0], 0,
        r * viewMatrix[0][1], r * viewMatrix[1][1], r * viewMatrix[2][1], 0,
        r * viewMatrix[0][2], r * viewMatrix[1][2], r * viewMatrix[2][2], 0,
        0, 0, 0, 1
    );
    setModelView();
    gl.uniform1i(modeLoc, MODE_EMISSIVE);
    gl.uniform4fv(colorLoc, flatten(vec4(1.0, 0.92, 0.78, 0.95)));
    gl.uniform1i(receiveShadowLoc, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sun.coronaTex);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    drawMesh(quadMesh);
    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
}

function drawRing() {
    if (!saturn.ringMatrix) return;
    modelMatrix = saturn.ringMatrix;
    setModelView();
    gl.uniform1i(modeLoc, MODE_EMISSIVE);
    gl.uniform4fv(colorLoc, flatten(vec4(0.95, 0.93, 0.88, 1.0)));
    gl.uniform1i(receiveShadowLoc, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, saturn.ringTex);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    drawMesh(ringMesh);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
}

// 1인칭 지평선 산맥 실루엣 (깊이 테스트 켜짐 → 산 아래로 지는 해/달이 자연스럽게 가려짐)
function drawHorizon(sky) {
    gl.uniform1i(modeLoc, MODE_FLAT);
    gl.uniform1i(receiveShadowLoc, false);

    // 원거리 산맥 (대기 원근감으로 살짝 밝음)
    const farCol = lerpVec3([0.025, 0.032, 0.055], [0.11, 0.16, 0.26], sky.day);
    modelMatrix = makeObserverMatrix(0.18);
    setModelView();
    gl.uniform4fv(colorLoc, flatten(vec4(farCol[0], farCol[1], farCol[2], 1.0)));
    drawMesh(farMountainMesh);

    // 근거리 산맥 + 발밑 지표면
    const nearCol = lerpVec3([0.012, 0.015, 0.024], [0.045, 0.065, 0.095], sky.day);
    modelMatrix = makeObserverMatrix(0.15);
    setModelView();
    gl.uniform4fv(colorLoc, flatten(vec4(nearCol[0], nearCol[1], nearCol[2], 1.0)));
    drawMesh(nearMountainMesh);
}

// 좌하단 Shadow Map 깊이 버퍼 실시간 미리보기(PiP)
function drawShadowDebug() {
    if (!showShadowMap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.floor(180 * dpr);
    const pad = Math.floor(16 * dpr);

    gl.viewport(pad, pad, size, size);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(debugProgram);
    gl.disableVertexAttribArray(vTexCoord);
    gl.enableVertexAttribArray(debugPosLoc);

    gl.bindBuffer(gl.ARRAY_BUFFER, debugQuadMesh.posBuffer);
    gl.vertexAttribPointer(debugPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, debugQuadMesh.count);
    gl.enable(gl.DEPTH_TEST);
}

//----------------------------------------------------------------------------
// 카메라, WASD 지표 이동 & HUD 갱신

function lerpAngle(current, target, t) {
    const diff = ((target - current + 540) % 360) - 180;
    return current + diff * t;
}

function updateProjection() {
    projectionMatrix = perspective(camera.fov, canvas.width / canvas.height, 0.03, 2500);
    gl.useProgram(program);
    gl.uniformMatrix4fv(projectionLoc, false, flatten(projectionMatrix));
}

function updateSurfaceHUD() {
    const hud = document.getElementById("surface-hud");
    if (camera.mode !== "surface") {
        hud.style.display = "none";
        return;
    }
    hud.style.display = "block";

    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const az = ((observer.yaw % 360) + 360) % 360;
    const compass = dirs[Math.round(az / 45) % 8];

    const latStr = Math.abs(observer.lat).toFixed(1) + "°" + (observer.lat >= 0 ? "N" : "S");
    // 태양 경도(lon)를 현지 태양시(00:00~23:59)로 변환
    const hours = ((12 + observer.lon / 15) % 24 + 24) % 24;
    const hh = String(Math.floor(hours)).padStart(2, "0");
    const mm = String(Math.floor((hours % 1) * 60)).padStart(2, "0");
    const zoom = (45 / camera.fov).toFixed(1);

    document.getElementById("hud-main").textContent =
        `방위 ${compass} (${Math.round(az)}°)  |  고도 ${observer.pitch.toFixed(0)}°  |  위도 ${latStr} · 현지시각 ${hh}:${mm}  |  줌 ${zoom}x`;
}

function updateCamera(dt) {
    const k = 1 - Math.exp(-dt * 6);

    // 망원경 줌(FOV) 부드러운 보간
    const targetFov = camera.mode === "surface" ? camera.targetFov : 45;
    if (Math.abs(camera.fov - targetFov) > 0.02) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 10));
        updateProjection();
    }

    if (camera.mode === "surface") {
        // WASD / 방향키로 관측자의 지구 위도·경도를 시선 기준으로 직접 걷기 이동
        let fwd = 0, right = 0;
        if (keys["KeyW"] || keys["ArrowUp"]) fwd += 1;
        if (keys["KeyS"] || keys["ArrowDown"]) fwd -= 1;
        if (keys["KeyD"] || keys["ArrowRight"]) right += 1;
        if (keys["KeyA"] || keys["ArrowLeft"]) right -= 1;

        if (fwd !== 0 || right !== 0) {
            const moveLen = Math.hypot(fwd, right);
            fwd /= moveLen;
            right /= moveLen;
            const y = radians(observer.yaw);
            const dNorth = fwd * Math.cos(y) - right * Math.sin(y);
            const dEast = fwd * Math.sin(y) + right * Math.cos(y);
            const walkSpeed = 24;   // 초당 24도 이동
            observer.lat = Math.max(-72, Math.min(72, observer.lat + dNorth * walkSpeed * dt));
            const cosLat = Math.max(0.3, Math.cos(radians(observer.lat)));
            observer.lon = ((observer.lon + (dEast * walkSpeed * dt) / cosLat + 540) % 360) - 180;
        }

        // 지구 태양 기준 좌표계에서 관측자의 지역 접평면 기저(East, North, Up) 계산
        const toSun = normalize(negate(earth.worldPos));
        const northPole = vec3(0, 1, 0);
        const eastAtNoon = normalize(cross(northPole, toSun));

        const lat = radians(observer.lat), lon = radians(observer.lon);
        const horiz = add(scale(Math.cos(lon), toSun), scale(Math.sin(lon), eastAtNoon));
        observer.up = normalize(add(scale(Math.cos(lat), horiz), scale(Math.sin(lat), northPole)));
        observer.east = normalize(cross(northPole, observer.up));
        observer.north = normalize(cross(observer.up, observer.east));

        camera.eye = add(earth.worldPos, scale(earth.radius + 0.01, observer.up));

        const y = radians(observer.yaw), p = radians(observer.pitch);
        const horizDir = add(scale(Math.cos(y), observer.north), scale(Math.sin(y), observer.east));
        const lookDir = add(scale(Math.cos(p), horizDir), scale(Math.sin(p), observer.up));
        viewMatrix = lookAt(camera.eye, add(camera.eye, lookDir), observer.up);
        updateSurfaceHUD();
    } else {
        if (cameraGoal) {
            camera.azimuth = lerpAngle(camera.azimuth, cameraGoal.azimuth, k);
            camera.elevation += (cameraGoal.elevation - camera.elevation) * k;
            camera.distance += (cameraGoal.distance - camera.distance) * k;
            const done = Math.abs(camera.elevation - cameraGoal.elevation) < 0.05 &&
                         Math.abs(camera.distance - cameraGoal.distance) < 0.05;
            if (done) cameraGoal = null;
        }

        const goalTarget = (followSelected && selected) ? selected.worldPos : vec3(0, 0, 0);
        camera.target = mix(camera.target, goalTarget, k);

        const az = radians(camera.azimuth), el = radians(camera.elevation), d = camera.distance;
        camera.eye = add(camera.target, vec3(
            d * Math.cos(el) * Math.sin(az),
            d * Math.sin(el),
            d * Math.cos(el) * Math.cos(az)
        ));
        viewMatrix = lookAt(camera.eye, camera.target, vec3(0, 1, 0));
        updateSurfaceHUD();
    }
}

function updateAngles(dt) {
    if (paused) return;
    const t = dt * timeScale;
    for (const b of bodies) {
        if (b.orbitPeriod) b.orbitAngle = (b.orbitAngle + 360 * t / b.orbitPeriod) % 360;
        if (b.spinPeriod) b.spinAngle = (b.spinAngle + 360 * t / b.spinPeriod) % 360;
    }
}

let lastTime = 0;
let fpsFrames = 0, fpsTime = 0;

function render(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    updateAngles(dt);
    updateTransforms(sun, mat4());
    updateCamera(dt);

    // Pass 1: 광원 시점 Shadow Map 생성 (지구-달 계)
    renderShadowMap();

    // Pass 2: 메인 장면 렌더링
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.0, 0.0, 0.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(program);
    gl.enableVertexAttribArray(vPosition);
    gl.enableVertexAttribArray(vTexCoord);

    const light = mult(viewMatrix, vec4(0, 0, 0, 1));
    gl.uniform3fv(lightPosLoc, flatten(vec3(light[0], light[1], light[2])));

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, earth.nightTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, shadowTexture);
    gl.activeTexture(gl.TEXTURE0);

    if (camera.mode === "surface") {
        const sky = computeSkyState();
        drawSkyDome(sky);
        drawStars(sky.starAlpha);
        modelMatrix = mat4();
        traverse(sun);
        drawCorona();
        drawRing();
        drawHorizon(sky);
    } else {
        drawStars(1.0);
        modelMatrix = mat4();
        traverse(sun);
        drawCorona();
        drawRing();
    }

    drawShadowDebug();

    updateFps(dt);
    requestAnimationFrame(render);
}

function updateFps(dt) {
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
        document.getElementById("fps").textContent = "FPS: " + Math.round(fpsFrames / fpsTime);
        fpsFrames = 0;
        fpsTime = 0;
    }
}

//----------------------------------------------------------------------------
// 천체 현상 프리셋 & 시간 배속 슬라이더 모드 전환

function configureSpeedSlider(isSurface) {
    const slider = document.getElementById("speed");
    if (isSurface) {
        slider.min = "0.001";
        slider.max = "0.2";
        slider.step = "0.001";
    } else {
        slider.min = "0.05";
        slider.max = "10";
        slider.step = "0.05";
    }
}

function setSpeed(val) {
    timeScale = val;
    document.getElementById("speed").value = val;
    const text = val < 0.05 ? val.toFixed(3) : val.toFixed(2).replace(/0$/, "");
    document.getElementById("speed-label").textContent = text;
}

function setPaused(val) {
    paused = val;
    document.getElementById("pause").textContent = paused ? "재생" : "일시정지";
}

function setActivePresetButton(name) {
    activePreset = name;
    document.querySelectorAll(".preset-btn").forEach((btn) => btn.classList.remove("active"));
    if (name) {
        const el = document.getElementById("preset-" + name);
        if (el) el.classList.add("active");
    }
}

function applyPreset(name) {
    setActivePresetButton(name);
    setPaused(false);

    // 수성·금성이 일식 시선을 가리지 않도록 태양 뒤쪽으로 배치
    sun.children[0].orbitAngle = 180;
    sun.children[1].orbitAngle = 195;

    if (name === "eclipse-space") {
        camera.mode = "orbit";
        camera.targetFov = 45;
        earth.orbitAngle = 0;
        earth.spinAngle = 155;
        moon.orbitAngle = 168;
        updateTransforms(sun, mat4());

        configureSpeedSlider(false);
        select(earth);
        document.getElementById("follow").checked = followSelected = true;
        cameraGoal = { azimuth: -52, elevation: 16, distance: 4.5 };
        setSpeed(0.12);
    } else if (name === "eclipse-surface") {
        // 현실적 지구-달 스케일(지구-태양 120, 지구-달 14)로 오후 서쪽 산맥 위 개기일식 관측
        camera.mode = "surface";
        camera.targetFov = 45;
        earth.orbitAngle = 0;
        moon.orbitAngle = 181.6;   // 183.12°에서 관측자 시선 기준 정확한 개기일식 절정
        updateTransforms(sun, mat4());

        observer.lat = 0;
        observer.lon = 58;
        observer.yaw = 270;
        observer.pitch = 16;
        cameraGoal = null;
        configureSpeedSlider(true);
        select(earth);
        setSpeed(0.003);
    } else if (name === "lunar-surface") {
        // 현실적 스케일로 동쪽 산맥 위로 뜬 보름달에 지구 그림자(블러드문)가 덮여가는 장면
        camera.mode = "surface";
        camera.targetFov = 45;
        earth.orbitAngle = 0;
        moon.orbitAngle = 354.9;   // 부분월식(밝은 달 + 붉은 그림자) → ~356.5°에서 완전 블러드문
        updateTransforms(sun, mat4());

        observer.lat = 0;
        observer.lon = 112;
        observer.yaw = 90;
        observer.pitch = 16;
        cameraGoal = null;
        configureSpeedSlider(true);
        select(moon);
        setSpeed(0.003);
    }
}

//----------------------------------------------------------------------------
// Picking: 오프스크린 프레임버퍼에 천체마다 ID 색으로 그린 뒤 클릭 지점의 픽셀을 읽는다

function resizePickBuffer() {
    gl.bindTexture(gl.TEXTURE_2D, pickTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0,
                  gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, pickDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);

    gl.bindFramebuffer(gl.FRAMEBUFFER, pickFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pickTexture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, pickDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function pick(x, y) {
    gl.useProgram(program);
    gl.enableVertexAttribArray(vPosition);
    gl.enableVertexAttribArray(vTexCoord);

    gl.bindFramebuffer(gl.FRAMEBUFFER, pickFramebuffer);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    picking = true;
    modelMatrix = mat4();
    traverse(sun);
    picking = false;

    const pixel = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 1);

    const id = pixel[0];
    select(id > 0 ? bodies[id - 1] : null);
}

function select(node) {
    selected = node;
    const info = document.getElementById("info");
    if (!node) {
        info.innerHTML = "행성을 클릭하세요.";
        return;
    }
    let html = "<b style='font-size:15px;color:#fff'>" + node.name + "</b><table>";
    for (const key in node.info) {
        html += "<tr><td>" + key + "</td><td>" + node.info[key] + "</td></tr>";
    }
    info.innerHTML = html + "</table>";
}

//----------------------------------------------------------------------------
// 이벤트

function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(canvas.clientWidth * dpr);
    canvas.height = Math.floor(canvas.clientHeight * dpr);

    updateProjection();
    resizePickBuffer();
}

function setupEvents() {
    document.getElementById("speed").oninput = function (event) {
        setSpeed(parseFloat(event.target.value));
    };

    document.getElementById("pause").onclick = function () {
        setPaused(!paused);
    };

    document.getElementById("reset-camera").onclick = function () {
        camera.mode = "orbit";
        camera.targetFov = 45;
        cameraGoal = { ...DEFAULT_CAMERA };
        document.getElementById("follow").checked = followSelected = false;
        setActivePresetButton(null);
        configureSpeedSlider(false);
        setSpeed(1.0);
    };

    document.getElementById("show-orbits").onchange = function (event) {
        showOrbits = event.target.checked;
    };

    document.getElementById("follow").onchange = function (event) {
        followSelected = event.target.checked;
        if (camera.mode === "surface") {
            camera.mode = "orbit";
            configureSpeedSlider(false);
            setSpeed(1.0);
        }
    };

    document.getElementById("show-shadowmap").onchange = function (event) {
        showShadowMap = event.target.checked;
        document.getElementById("shadow-label").style.display = showShadowMap ? "block" : "none";
    };

    document.getElementById("preset-eclipse-space").onclick = () => applyPreset("eclipse-space");
    document.getElementById("preset-eclipse-surface").onclick = () => applyPreset("eclipse-surface");
    document.getElementById("preset-lunar-surface").onclick = () => applyPreset("lunar-surface");

    window.addEventListener("keydown", function (event) {
        keys[event.code] = true;
    });
    window.addEventListener("keyup", function (event) {
        keys[event.code] = false;
    });
    window.addEventListener("blur", function () {
        for (const k in keys) keys[k] = false;
    });

    // 드래그: 궤도 시점 회전 / 1인칭 360° 둘러보기 / 클릭: 천체 선택
    let dragging = false, moved = 0, lastX = 0, lastY = 0;

    canvas.addEventListener("mousedown", function (event) {
        dragging = true;
        moved = 0;
        lastX = event.clientX;
        lastY = event.clientY;
        canvas.style.cursor = "grabbing";
    });

    window.addEventListener("mousemove", function (event) {
        if (!dragging) return;
        const dx = event.clientX - lastX, dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        moved += Math.abs(dx) + Math.abs(dy);

        if (camera.mode === "surface") {
            const sens = 0.25 * (camera.fov / 45);
            observer.yaw = (observer.yaw - dx * sens + 360) % 360;
            observer.pitch = Math.max(-15, Math.min(85, observer.pitch + dy * sens));
        } else {
            cameraGoal = null;
            camera.azimuth -= dx * 0.4;
            camera.elevation = Math.max(-85, Math.min(85, camera.elevation + dy * 0.4));
        }
    });

    window.addEventListener("mouseup", function (event) {
        if (!dragging) return;
        dragging = false;
        canvas.style.cursor = "grab";
        if (moved > 4 || camera.mode === "surface") return;

        const rect = canvas.getBoundingClientRect();
        const x = Math.floor((event.clientX - rect.left) * canvas.width / rect.width);
        const y = Math.floor(canvas.height - (event.clientY - rect.top) * canvas.height / rect.height);
        pick(x, y);
    });

    // 휠: 궤도 모드 확대·축소 / 1인칭 모드 망원경 줌(FOV 55° ↔ 4°, 최대 11.2배)
    canvas.addEventListener("wheel", function (event) {
        event.preventDefault();
        if (camera.mode === "surface") {
            camera.targetFov = Math.max(4, Math.min(55, camera.targetFov * Math.exp(event.deltaY * 0.001)));
        } else {
            cameraGoal = null;
            camera.distance *= Math.exp(event.deltaY * 0.001);
            camera.distance = Math.max(2.5, Math.min(150, camera.distance));
        }
    }, { passive: false });
}
