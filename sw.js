const CACHE = "body-map-v32";
const SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./js/app.js?v=32",
  "./js/muscles.js",
  "./js/model.js",
  "./js/records.js",
  "./js/walk.js",
  "./js/plates.js?v=13",
  "./js/fk.js",
  "./js/rig-generated.js",
  "./js/muscle-data.js",
  "./js/muscle-model.js",
  "./js/solver.js",
  "./js/body3d.js?v=32",
  "./js/solver.js?v=32",
  "./js/body-shape.js?v=32",
  "./data/body-profile.json",
  "./data/body-profile-male.json",
  "./vendor/three/three.core.js",
  "./vendor/three/three.module.js",
  "./vendor/three/addons/controls/OrbitControls.js",
  "./assets/body/female-mannequin.gltf?v=32",
  "./assets/body/male-mannequin.gltf?v=32",
  "./assets/puppet/puppet.json",
  "./assets/puppet/occupancy.png",
  "./assets/plates/front-base.png",
  "./assets/plates/front-muscles.png",
  "./assets/plates/side-base.png",
  "./assets/plates/side-muscles.png",
  "./assets/plates/back-base.png",
  "./assets/plates/back-muscles.png",
  "./assets/puppet/side-base-trunk.png",
  "./assets/puppet/side-base-upper-arm.png",
  "./assets/puppet/side-base-forearm.png",
  "./assets/puppet/side-base-thigh.png",
  "./assets/puppet/side-base-shank.png",
  "./assets/puppet/side-base-foot.png",
  "./assets/puppet/side-base-trunk-far.png",
  "./assets/puppet/side-base-upper-arm-far.png",
  "./assets/puppet/side-base-forearm-far.png",
  "./assets/puppet/side-base-thigh-far.png",
  "./assets/puppet/side-base-shank-far.png",
  "./assets/puppet/side-base-foot-far.png",
  "./assets/puppet/side-muscles-trunk.png",
  "./assets/puppet/side-muscles-upper-arm.png",
  "./assets/puppet/side-muscles-forearm.png",
  "./assets/puppet/side-muscles-thigh.png",
  "./assets/puppet/side-muscles-shank.png",
  "./assets/puppet/side-muscles-foot.png",
  "./assets/puppet/side-muscles-trunk-far.png",
  "./assets/puppet/side-muscles-upper-arm-far.png",
  "./assets/puppet/side-muscles-forearm-far.png",
  "./assets/puppet/side-muscles-thigh-far.png",
  "./assets/puppet/side-muscles-shank-far.png",
  "./assets/puppet/side-muscles-foot-far.png",
  "./assets/puppet/side-base-cap-shoulder.png",
  "./assets/puppet/side-base-cap-shoulder-far.png",
  "./assets/puppet/side-base-cap-elbow.png",
  "./assets/puppet/side-base-cap-elbow-far.png",
  "./assets/puppet/side-base-cap-hip.png",
  "./assets/puppet/side-base-cap-hip-far.png",
  "./assets/puppet/side-base-cap-knee.png",
  "./assets/puppet/side-base-cap-knee-far.png",
  "./assets/puppet/side-muscles-cap-shoulder.png",
  "./assets/puppet/side-muscles-cap-shoulder-far.png",
  "./assets/puppet/side-muscles-cap-elbow.png",
  "./assets/puppet/side-muscles-cap-elbow-far.png",
  "./assets/puppet/side-muscles-cap-hip.png",
  "./assets/puppet/side-muscles-cap-hip-far.png",
  "./assets/puppet/side-muscles-cap-knee.png",
  "./assets/puppet/side-muscles-cap-knee-far.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "skip-waiting") self.skipWaiting();
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  return cache.match(request) || cache.match(request, { ignoreSearch: true });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(async () => (await fromCache("./index.html")) || (await fromCache("./")) || new Response("Offline", { status: 504 })),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => fromCache(request).then((hit) => hit || new Response("", { status: 504 }))),
  );
});
