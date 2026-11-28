import { useMemo, type CSSProperties } from "react";

// A slowly turning network of pulsing nodes (three.js), drawn in a sandboxed
// iframe so its script and WebGL stay apart from the app. Only the canvas is
// kept from the original effect: its page's text, icons, fonts and photo were
// hidden anyway, so they aren't fetched.

type EffectMode = "light" | "dark";

export type TopologyFieldProps = {
  mode?: EffectMode;
  hue?: number;
  saturation?: number;
  brightness?: number;
  className?: string;
  style?: CSSProperties;
};

const TOPOLOGY_FIELD_DEFAULTS = {
  mode: "dark",
  hue: 0,
  saturation: 1,
  brightness: 1,
} as const;

const BACKGROUND = { dark: "#070707", light: "#f5f5f5" } as const;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function buildDocument(mode: EffectMode) {
  const background = BACKGROUND[mode];
  // light mode: the white network is inverted to dark lines on light
  const invert = mode === "light" ? "filter: invert(1) hue-rotate(180deg);" : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<style>
html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: ${background}; color-scheme: ${mode}; }
#animationCanvas { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; ${invert} }
</style>
</head>
<body>
<canvas id="animationCanvas"></canvas>
<script>
(function () {
  if (!window.THREE) return; // offline: just the plain background
  var canvas = document.getElementById('animationCanvas');
  var width = window.innerWidth, height = window.innerHeight;
  var scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0a0a0a, 300, 950);
  var camera = new THREE.PerspectiveCamera(60, width / height, 1, 2000);
  camera.position.z = 650;
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  var group = new THREE.Group();
  scene.add(group);

  var numNodes = 120, nodes = [];
  var nodeGeo = new THREE.SphereGeometry(1, 16, 16);
  for (var i = 0; i < numNodes; i++) {
    var phi = Math.acos(-1 + (2 * i) / numNodes);
    var theta = Math.sqrt(numNodes * Math.PI) * phi;
    var mesh = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
    mesh.position.set(Math.cos(theta) * Math.sin(phi), Math.sin(theta) * Math.sin(phi), Math.cos(phi));
    mesh.userData = { baseSize: Math.random() * 1.5 + 1.0, pulseSpeed: Math.random() * 0.02 + 0.015, pulseOffset: Math.random() * Math.PI * 2 };
    group.add(mesh);
    nodes.push(mesh);
  }

  var linePos = [], lineColors = [], threshold = 0.45;
  for (var a = 0; a < numNodes; a++) {
    for (var b = a + 1; b < numNodes; b++) {
      var dist = nodes[a].position.distanceTo(nodes[b].position);
      if (dist < threshold) {
        linePos.push(nodes[a].position.x, nodes[a].position.y, nodes[a].position.z, nodes[b].position.x, nodes[b].position.y, nodes[b].position.z);
        var alpha = (1 - dist / threshold) * 0.8;
        lineColors.push(alpha, alpha, alpha, alpha, alpha, alpha);
      }
    }
  }
  var lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  lineGeo.setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3));
  group.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.65
  })));

  function resize() {
    width = window.innerWidth; height = window.innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    var R = width > 768 ? 380 : 200;
    group.scale.set(R, R, R);
    group.position.set(width > 768 ? width * 0.2 : 0, width > 768 ? -height * 0.05 : -height * 0.2, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  var time = 0;
  function animate() {
    requestAnimationFrame(animate);
    time += 1;
    group.rotation.y = time * 0.0018;
    group.rotation.x = 0.2;
    group.rotation.z = time * 0.0006;
    nodes.forEach(function (m) {
      var p = m.userData;
      var pulse = (Math.sin(time * p.pulseSpeed + p.pulseOffset) + 1) / 2;
      var s = (p.baseSize + pulse * 1.8) / group.scale.x;
      m.scale.set(s, s, s);
      m.material.opacity = 0.4 + pulse * 0.6;
    });
    renderer.render(scene, camera);
  }
  animate();
})();
</script>
</body>
</html>`;
}

export default function TopologyField({
  mode = TOPOLOGY_FIELD_DEFAULTS.mode,
  hue = TOPOLOGY_FIELD_DEFAULTS.hue,
  saturation = TOPOLOGY_FIELD_DEFAULTS.saturation,
  brightness = TOPOLOGY_FIELD_DEFAULTS.brightness,
  className,
  style,
}: TopologyFieldProps) {
  const safeMode: EffectMode = mode === "light" ? "light" : "dark";
  const source = useMemo(() => buildDocument(safeMode), [safeMode]);
  const safeHue = clamp(hue, -180, 180);
  const safeSaturation = clamp(saturation, 0, 2);
  const safeBrightness = clamp(brightness, 0.35, 1.65);
  const filter =
    safeHue === 0 && safeSaturation === 1 && safeBrightness === 1
      ? undefined
      : `hue-rotate(${safeHue}deg) saturate(${safeSaturation}) brightness(${safeBrightness})`;

  return (
    <iframe
      className={className}
      data-mode={safeMode}
      title="Animated network background"
      aria-hidden
      tabIndex={-1}
      srcDoc={source}
      // scripts only: no access to the app, its cookies or its storage
      sandbox="allow-scripts"
      loading="eager"
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        border: 0,
        background: BACKGROUND[safeMode],
        filter,
        ...style,
      }}
    />
  );
}
