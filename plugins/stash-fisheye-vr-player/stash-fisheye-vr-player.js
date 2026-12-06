/*

 * Stash Fisheye VR Player 1.0.0 (v0.5.2 screen baseline)

 *

 * Extends Stash's native videojs-vr projection menu with custom fisheye

 * surfaces that reuse the live Three.js/video texture objects created by

 * Stash. The RF52 renderer is based on the validated v0.4.6 geometry with

 * the v0.4.7 inward-sampling experiment removed. A small configurable lens

 * mask is applied only to 8000x4000 RF52 sources.

 */

(() => {

  "use strict";



  const NAME = "Stash Fisheye VR Player";

  const VERSION = "1.0.0";

  const RUNTIME_KEY = "__stashFisheyeVRPRuntime";

  const STATE_KEY = "__stashFisheyeVRPState";

  const PATCH_KEY = "__stashFisheyeVRPMenuPatch";

  const LOCATION_EVENT_KEY = "__stashFisheyeVRPLocationEvent";



  const CONFIG = {

    debug: false,

    autoSelect: {

      enabled: true,

      onPlay: true,

      useFilenameFallback: false,

    },

    syncIntervalMs: 1500,

    initialProbeMs: 250,

    initialProbeTimeoutMs: 60000,

    rf52: {

      leftCircle: { x: 2130, y: 2041, r: 1849 },

      rightCircle: { x: 1955, y: 2037, r: 1845 },

      calibrationSize: 4096,

      centeredCalibrationCrop: true,

      // Final RF52 default requested after testing v0.4.8-v0.4.11.

      // Lower start = larger mask / more edge FOV removed.

      lensMask8000x4000Start: 0.970,

      lensMask8000x4000End: 0.995,

    },

  };



  const CUSTOM = {

    "190 LR": { fov: 190, mode: "generic" },

    "190 LR RF52": { fov: 190, mode: "rf52" },

    "200 LR": { fov: 200, mode: "generic" },

    // These remain in the player menu with normal names. The current

    // implementation is generic 220° because representative MKX220/VRCA220

    // files are not available for validation yet.

    "220 LR MKX220": { fov: 220, mode: "generic" },

    "220 LR VRCA220": { fov: 220, mode: "generic" },

  };



  const RF52_CFG = CUSTOM["190 LR RF52"];

  Object.assign(RF52_CFG, CONFIG.rf52);



  const TYPES = Object.keys(CUSTOM);

  const state = window[STATE_KEY] || (window[STATE_KEY] = {

    player: null,

    vr: null,

    menu: null,

    activeType: null,

    activeProjection: null,

    activeSourceKey: "",

    activeVRKey: null,

    lastError: "",

    lastMessage: "",

    lastSourceSuggestion: "",

    sceneId: "",

    sceneTags: [],

    sceneAutoTarget: "",

    sceneTagStatus: "",

    autoLastAppliedKey: "",

    manualOverrideKey: "",

    autoInFlight: false,

    sceneTagPromise: null,

    sceneTagPromiseSceneId: "",

    recoveryTimer: null,

    autoSelectTimer: null,

    appliedCount: 0,

    renderCount: 0,

    version: VERSION,

  });

  state.version = VERSION;



  function api() {

    return window.PluginApi || null;

  }



  function preferXR() {

    return /OculusBrowser|Quest/i.test(navigator.userAgent || "");

  }



  function xrContext() {

    const player = getPlayer();

    const video = player?.el?.()?.querySelector?.("video");

    return `${getCurrentPathname()}|${video?.currentSrc || player?.currentSrc?.() || ""}`;

  }



  function selectXR(type) {

    state.xrSelection = { type, context: xrContext() };

  }



  function debug(...args) {

    if (CONFIG.debug) console.debug(`[${NAME} ${VERSION}]`, ...args);

  }



  function setError(prefix, err) {

    const text = `${prefix}: ${String(err)}`;

    state.lastError = text;

    console.error(`[${NAME} ${VERSION}] ${text}`);

    return text;

  }



  function getPlayer() {

    try {

      const p = api()?.utils?.InteractiveUtils?.getPlayer?.();

      if (p && !p.isDisposed?.()) return p;

    } catch (e) {

      setError("getPlayer", e);

    }

    try {

      const p = window.videojs?.getPlayer?.("VideoJsPlayer");

      if (p && !p.isDisposed?.()) return p;

    } catch (e) {

      setError("videojs.getPlayer", e);

    }

    return null;

  }



  function getVR(player) {

    // Stash deliberately avoids constructing videojs-vr on Quest. Inspection
    // must not instantiate that legacy renderer alongside the WebXR path.
    if (preferXR()) return null;

    try {

      return player?.vr?.() || null;

    } catch (e) {

      setError("player.vr()", e);

      return null;

    }

  }



  function getMenu(player) {

    try {

      return player?.vrMenu?.() || null;

    } catch (e) {

      setError("player.vrMenu()", e);

      return null;

    }

  }



  function getVideo(vr, player) {

    return vr?.videoEl

      || vr?.video

      || player?.el?.()?.querySelector?.("video")

      || null;

  }



  function getDimensions(vr, player) {

    const video = getVideo(vr, player);

    return {

      width: Number(video?.videoWidth || vr?.videoWidth || 0),

      height: Number(video?.videoHeight || vr?.videoHeight || 0),

    };

  }



  function getSourceURL(vr, player) {

    try {

      return String(

        getVideo(vr, player)?.currentSrc

        || player?.currentSrc?.()

        || player?.currentSource?.()?.src

        || ""

      );

    } catch (_) {

      return "";

    }

  }



  function getSourceLabel(url) {

    if (!url) return "";

    try {

      const clean = url.split(/[?#]/)[0];

      return decodeURIComponent(clean.slice(clean.lastIndexOf("/") + 1));

    } catch (_) {

      return url.slice(url.lastIndexOf("/") + 1);

    }

  }



  function getCurrentPathname() {

    try {

      return String(window.location?.pathname || "");

    } catch (_) {

      return "";

    }

  }



  function getCurrentSceneId(pathname = getCurrentPathname()) {

    const match = String(pathname || "").match(/\/(?:scenes|scene)\/(\d+)(?:\/|$)/i);

    return match ? match[1] : "";

  }



  function normalizeTagName(name) {

    return String(name || "")

      .trim()

      .toLowerCase()

      .replace(/[^a-z0-9]+/g, "");

  }



  const NATIVE_AUTO_TYPES = new Set(["180 LR", "360 TB"]);



  function inferProjectionFromTags(tags) {

    const normalized = new Set((Array.isArray(tags) ? tags : []).map(normalizeTagName).filter(Boolean));

    const hasAny = (...names) => names.some((name) => normalized.has(normalizeTagName(name)));

    const hasSBS = hasAny("SBS", "SBSL", "SBS2L", "LR", "3DH");

    const hasTB = hasAny("TB", "TBL", "TB2L", "AB", "ABL", "AB2L", "3DV", "OVERUNDER");



    if (hasAny("RF52", "CUV") && hasSBS) return "190 LR RF52";

    if (hasAny("MKX220") && hasSBS) return "220 LR MKX220";

    if (hasAny("VRCA220", "VRCAX220") && hasSBS) return "220 LR VRCA220";

    if (hasAny("MKX200", "MKX200RAW") && hasSBS) return "200 LR";

    if (hasAny("FISHEYE", "FISHEYE190") && hasSBS) return "190 LR";



    // Native Stash projections are also auto-selected when the tag pair is explicit.

    if (hasAny("DOME") && hasSBS) return "180 LR";

    if (hasAny("SPHERE") && hasTB) return "360 TB";

    return "";

  }



  function setSceneContextFromPath(pathname = getCurrentPathname()) {

    const sceneId = getCurrentSceneId(pathname);

    if (sceneId === state.sceneId) return sceneId;



    state.sceneId = sceneId;

    state.sceneTitle = "";

    state.sceneTags = [];

    state.sceneTagPromise = null;

    state.sceneTagPromiseSceneId = "";

    state.sceneAutoTarget = "";

    state.xrSelection = null;

    state.sceneTagStatus = sceneId ? "loading" : "";

    state.autoLastAppliedKey = "";

    state.manualOverrideKey = "";

    state.autoInFlight = false;

    return sceneId;

  }



  async function fetchSceneTags(sceneId) {

    if (!sceneId) return [];

    const query = `

      query SFVRPSceneTags($id: ID!) {

        findScene(id: $id) {

          title

          id

          tags {

            id

            name

          }

        }

      }`;



    const endpoint = `${window.location.origin}/graphql`;

    const response = await fetch(endpoint, {

      method: "POST",

      credentials: "same-origin",

      headers: { "Content-Type": "application/json", "Accept": "application/json" },

      body: JSON.stringify({ query, variables: { id: sceneId } }),

    });

    if (!response.ok) throw new Error(`GraphQL HTTP ${response.status}`);

    const payload = await response.json();

    if (Array.isArray(payload?.errors) && payload.errors.length) {

      throw new Error(payload.errors.map((e) => e?.message || String(e)).join("; "));

    }

    if (state.sceneId === sceneId) state.sceneTitle = payload?.data?.findScene?.title || "";

    return Array.isArray(payload?.data?.findScene?.tags)

      ? payload.data.findScene.tags.map((tag) => String(tag?.name || "")).filter(Boolean)

      : [];

  }



  async function ensureSceneTags(sceneId = state.sceneId) {

    if (!sceneId) return [];

    if (state.sceneTags?.length || state.sceneTagStatus === "ready") return state.sceneTags;

    if (state.sceneTagPromise && state.sceneTagPromiseSceneId === sceneId) {

      return state.sceneTagPromise;

    }



    state.sceneTagStatus = "loading";

    state.sceneTagPromiseSceneId = sceneId;

    const promise = fetchSceneTags(sceneId)

      .then((tags) => {

        if (state.sceneId === sceneId) {

          state.sceneTags = tags;

          state.sceneAutoTarget = inferProjectionFromTags(tags);

          state.sceneTagStatus = "ready";

        }

        return tags;

      })

      .catch((err) => {

        if (state.sceneId === sceneId) {

          state.sceneTagStatus = `error: ${String(err)}`;

          state.sceneTags = [];

          state.sceneAutoTarget = "";

        }

        setError("scene tag query", err);

        return [];

      })

      .finally(() => {

        if (state.sceneTagPromiseSceneId === sceneId) {

          state.sceneTagPromise = null;

          state.sceneTagPromiseSceneId = "";

        }

      });

    state.sceneTagPromise = promise;

    return promise;

  }



  function scheduleAutoSelect(delay = 150) {

    if (!CONFIG.autoSelect.enabled || !CONFIG.autoSelect.onPlay) return;

    clearTimeout(state.autoSelectTimer);

    state.autoSelectTimer = setTimeout(() => {

      autoSelectForCurrentScene().catch((e) => {

        const text = setError("autoSelect", e);

        message(text, true, 9000);

      });

    }, delay);

  }



  async function autoSelectForCurrentScene() {

    if (!CONFIG.autoSelect.enabled || !CONFIG.autoSelect.onPlay) return false;

    const sceneId = setSceneContextFromPath();

    if (!sceneId || state.autoInFlight) return false;



    const startingContext = xrContext();

    const tags = await ensureSceneTags(sceneId);

    if (getCurrentSceneId() !== sceneId || xrContext() !== startingContext) return false;

    let target = inferProjectionFromTags(tags);

    if (!target && CONFIG.autoSelect.useFilenameFallback) {

      const player = getPlayer();

      const vr = getVR(player);

      const sourceLabel = getSourceLabel(getSourceURL(vr, player));

      target = inferProjectionFromFilename(sourceLabel);

    }

    state.sceneAutoTarget = target || "";

    if (!target || (!CUSTOM[target] && !NATIVE_AUTO_TYPES.has(target))) return false;



    const contextKey = sourceContextKey(sceneId);

    if (state.manualOverrideKey && state.manualOverrideKey === contextKey) {

      debug("auto-select suppressed by manual override", target);

      return false;

    }



    const player = getPlayer();

    if (!player) return false;

    if (player.paused?.() !== false) return false;

    const applyKey = `${contextKey}|${target}`;

    if (state.autoLastAppliedKey === applyKey) return false;



    selectXR(target);

    if (preferXR() && (CUSTOM[target] || NATIVE_AUTO_TYPES.has(target))) {

      // Quest must not initialize videojs-vr just to choose an XR projection.

      // Keep the ordinary video element playing until the user enters WebXR.

      state.activeType = null;

      state.activeProjection = target;

      state.autoLastAppliedKey = applyKey;

      state.lastError = "";

      return true;

    }

    const menuPlugin = getMenu(player);

    if (!menuPlugin) return false;



    state.autoInFlight = true;

    try {

      await Promise.resolve(menuPlugin.loadVR(target));

      if (state.activeProjection !== target) {

        debug("auto-select did not confirm application", target);

        return false;

      }

      state.autoLastAppliedKey = applyKey;

      state.lastError = "";

      message(`Automatically selected ${target} from scene tags`, false, 3500);

      return true;

    } finally {

      state.autoInFlight = false;

    }

  }



  function message(text, error = false, ms = 4500) {

    state.lastMessage = text;

    if (error) state.lastError = text;

    console[error ? "error" : "info"](`[${NAME} ${VERSION}] ${text}`);



    try {

      const player = state.player;

      const host = player?.el?.();

      if (!host) return;

      let box = host.querySelector?.(".stash-fisheye-vrp-status");

      if (!box) {

        box = document.createElement("div");

        box.className = "stash-fisheye-vrp-status";

        box.style.cssText = [

          "position:absolute", "left:12px", "top:12px", "z-index:999999",

          "padding:6px 10px", "border-radius:6px",

          "background:rgba(0,0,0,.78)", "color:#fff",

          "font:13px/1.3 sans-serif", "pointer-events:none",

        ].join(";");

        host.appendChild(box);

      }

      box.textContent = `${NAME}: ${text}`;

      box.style.display = "block";

      clearTimeout(box.__hideTimer);

      box.__hideTimer = setTimeout(() => { box.style.display = "none"; }, ms);

    } catch (_) {}

  }



  function removeOwnMeshes(vr) {

    if (!vr?.scene) return 0;

    const doomed = [];

    vr.scene.traverse?.((obj) => {

      if (obj?.userData?.stashFisheyeVRP) doomed.push(obj);

    });

    for (const obj of doomed) {

      obj.parent?.remove(obj);

      obj.geometry?.dispose?.();

      obj.material?.dispose?.();

    }

    return doomed.length;

  }



  function removeStockVideoMeshes(vr) {

    if (!vr?.scene) return 0;

    const texture = vr.videoTexture;

    const doomed = [];

    vr.scene.traverse?.((obj) => {

      if (!obj?.isMesh) return;

      const map = obj.material?.map;

      if (map === texture || obj.userData?.stashFisheyeVRP) doomed.push(obj);

    });

    for (const obj of doomed) {

      obj.parent?.remove(obj);

      if (obj.userData?.stashFisheyeVRP) {

        obj.geometry?.dispose?.();

        obj.material?.dispose?.();

      }

    }

    return doomed.length;

  }



  function getThreeConstructors(vr) {

    const templateGeometry = vr?.movieGeometry;

    const templateMesh = vr?.movieScreen;

    const templateMaterial = vr?.movieMaterial;

    if (!templateGeometry || !templateMesh || !templateMaterial) {

      throw new Error("Live videojs-vr geometry/mesh/material unavailable");

    }



    const BufferGeometryCtor = templateGeometry.constructor;

    const positionAttr = templateGeometry.getAttribute?.("position") || templateGeometry.attributes?.position;

    const uvAttr = templateGeometry.getAttribute?.("uv") || templateGeometry.attributes?.uv;

    const BufferAttributeCtor = positionAttr?.constructor || uvAttr?.constructor;

    const MeshCtor = templateMesh.constructor;

    const MaterialCtor = templateMaterial.constructor;



    if (!BufferGeometryCtor || !BufferAttributeCtor || !MeshCtor || !MaterialCtor) {

      throw new Error("Could not derive Three.js constructors from live VR objects");

    }

    return { BufferGeometryCtor, BufferAttributeCtor, MeshCtor, MaterialCtor };

  }



  function makeFisheyeBufferGeometry(vr, cfg, eye, player, constructors = getThreeConstructors(vr)) {

    const { BufferGeometryCtor, BufferAttributeCtor } = constructors;

    const geometry = new BufferGeometryCtor();

    const dimensions = getDimensions(vr, player);

    const sourceWidth = dimensions.width;

    const sourceHeight = dimensions.height;



    if (!(sourceWidth > 0 && sourceHeight > 0)) {

      throw new Error(`Video dimensions unavailable: ${sourceWidth}x${sourceHeight}`);

    }



    const azimuthSegments = Math.max(96, (vr.options_?.sphereDetail || 32) * 3);

    const polarSegments = Math.max(64, (vr.options_?.sphereDetail || 32) * 2);

    const radius = 256;

    const halfFov = (cfg.fov * Math.PI) / 360;

    const positions = [];

    const uvs = [];

    const colors = [];



    const pushVertex = (theta, phi) => {

      const s = Math.sin(theta);

      const x = radius * s * Math.cos(phi);

      const y = radius * s * Math.sin(phi);

      const z = -radius * Math.cos(theta);

      positions.push(x, y, z);



      const r = Math.min(1, theta / halfFov);



      if (cfg.mode === "rf52") {

        const eyeWidth = sourceWidth / 2;

        const cropSize = cfg.centeredCalibrationCrop

          ? Math.min(eyeWidth, sourceHeight)

          : eyeWidth;

        const scale = cropSize / cfg.calibrationSize;

        const calibrationPixelSize = cfg.calibrationSize * scale;

        const cropX = Math.max(0, (eyeWidth - calibrationPixelSize) / 2);

        const cropY = Math.max(0, (sourceHeight - calibrationPixelSize) / 2);



        // Canon raw recording arrangement:

        // raw half 0 = physical RIGHT lens

        // raw half 1 = physical LEFT lens

        //

        // Stash/videojs-vr eye assignment remains normal LR:

        // eye "left"  -> raw half 0

        // eye "right" -> raw half 1

        //

        // Therefore the physical-lens calibration is selected by raw half.

        const rawHalf = eye === "left" ? 0 : 1;

        const physicalEye = rawHalf === 0 ? "right" : "left";

        const c = physicalEye === "left" ? cfg.leftCircle : cfg.rightCircle;



        const localX = cropX + c.x * scale + r * c.r * scale * Math.cos(phi);

        const localY = cropY + c.y * scale + r * c.r * scale * Math.sin(phi);

        const sx = rawHalf * eyeWidth + localX;

        const sy = localY;

        uvs.push(sx / sourceWidth, sy / sourceHeight);



        let mask = 1;

        if (CONFIG.shoulderProtection !== false && sourceWidth === 8000 && sourceHeight === 4000) {

          const start = Number(cfg.lensMask8000x4000Start);

          const end = Number(cfg.lensMask8000x4000End);

          mask = end > start

            ? Math.max(0, Math.min(1, (end - r) / (end - start)))

            : 1;

        }

        colors.push(mask, mask, mask);

      } else {

        uvs.push(

          0.5 + 0.5 * r * Math.cos(phi),

          0.5 + 0.5 * r * Math.sin(phi),

        );

        colors.push(1, 1, 1);

      }

    };



    for (let p = 0; p < polarSegments; p += 1) {

      const t0 = halfFov * (p / polarSegments);

      const t1 = halfFov * ((p + 1) / polarSegments);

      for (let a = 0; a < azimuthSegments; a += 1) {

        const p0 = (2 * Math.PI * a) / azimuthSegments;

        const p1 = (2 * Math.PI * (a + 1)) / azimuthSegments;

        if (p === 0) {

          pushVertex(t0, p0);

          pushVertex(t1, p0);

          pushVertex(t1, p1);

        } else {

          pushVertex(t0, p0);

          pushVertex(t1, p0);

          pushVertex(t0, p1);

          pushVertex(t0, p1);

          pushVertex(t1, p0);

          pushVertex(t1, p1);

        }

      }

    }



    const position = new BufferAttributeCtor(new Float32Array(positions), 3);

    const uv = new BufferAttributeCtor(new Float32Array(uvs), 2);

    const color = new BufferAttributeCtor(new Float32Array(colors), 3);



    if (typeof geometry.setAttribute === "function") {

      geometry.setAttribute("position", position);

      geometry.setAttribute("uv", uv);

      geometry.setAttribute("color", color);

    } else if (typeof geometry.addAttribute === "function") {

      geometry.addAttribute("position", position);

      geometry.addAttribute("uv", uv);

      geometry.addAttribute("color", color);

    } else {

      throw new Error("Live BufferGeometry has neither setAttribute nor addAttribute");

    }

    geometry.computeBoundingSphere?.();

    return geometry;

  }



  function makeMaterial(vr) {

    if (vr.movieMaterial?.clone) {

      const material = vr.movieMaterial.clone();

      material.map = vr.videoTexture;

      material.vertexColors = true;

      material.needsUpdate = true;

      return material;

    }

    const { MaterialCtor } = getThreeConstructors(vr);

    return new MaterialCtor({

      map: vr.videoTexture,

      vertexColors: true,

      side: 1,

      overdraw: true,

    });

  }



  function makeEyeMesh(vr, cfg, eye, player) {

    const { MeshCtor } = getThreeConstructors(vr);

    const geometry = makeFisheyeBufferGeometry(vr, cfg, eye, player);

    const material = makeMaterial(vr);

    const uvAttr = geometry.getAttribute?.("uv") || geometry.attributes?.uv;

    if (!uvAttr?.array) throw new Error("Generated geometry has no UV attribute");



    if (cfg.mode !== "rf52") {

      const offset = eye === "right" ? 0.5 : 0;

      for (let i = 0; i < uvAttr.array.length; i += 2) {

        uvAttr.array[i] = offset + uvAttr.array[i] * 0.5;

      }

    }

    uvAttr.needsUpdate = true;



    const mesh = new MeshCtor(geometry, material);

    mesh.scale.x = 1;

    if (eye === "left") {

      mesh.layers.set(1);

      mesh.layers.enable(0);

    } else {

      mesh.layers.set(2);

    }

    mesh.userData = mesh.userData || {};

    mesh.userData.stashFisheyeVRP = true;

    mesh.userData.stashFisheyeVRPType = eye;

    return mesh;

  }



  function waitForRenderableVR(player, initialVR, timeoutMs = 12000) {

    return new Promise((resolve, reject) => {

      const started = Date.now();

      let timer = null;

      let poll = null;



      const getCurrentVR = () => getVR(player) || initialVR || null;

      const cleanup = () => {

        if (timer) clearTimeout(timer);

        if (poll) clearInterval(poll);

        const video = getVideo(getCurrentVR(), player);

        try {

          video?.removeEventListener?.("loadedmetadata", check);

          video?.removeEventListener?.("canplay", check);

          video?.removeEventListener?.("durationchange", check);

          video?.removeEventListener?.("emptied", check);

        } catch (_) {}

      };

      const fail = () => {

        cleanup();

        const current = getCurrentVR();

        const dims = getDimensions(current, player);

        reject(new Error(`Video/VR scene not ready after ${timeoutMs}ms (${dims.width}x${dims.height})`));

      };

      function check() {

        const current = getCurrentVR();

        const dims = getDimensions(current, player);

        if (current?.scene && current?.videoTexture && dims.width > 0 && dims.height > 0) {

          cleanup();

          resolve(current);

          return true;

        }

        if (Date.now() - started >= timeoutMs) fail();

        return false;

      }

      const initialVideo = getVideo(getCurrentVR(), player);

      try {

        initialVideo?.addEventListener?.("loadedmetadata", check);

        initialVideo?.addEventListener?.("canplay", check);

        initialVideo?.addEventListener?.("durationchange", check);

        initialVideo?.addEventListener?.("emptied", check);

      } catch (_) {}

      poll = setInterval(check, 100);

      timer = setTimeout(fail, timeoutMs);

      check();

    });

  }



  function renderCustom(vr, type, player, { silent = false } = {}) {

    const cfg = CUSTOM[type];

    if (!cfg) return false;

    const dimensions = getDimensions(vr, player);

    if (!vr?.scene || !vr?.videoTexture) {

      throw new Error("VR scene or video texture unavailable after stock init");

    }

    if (!(dimensions.width > 0 && dimensions.height > 0)) {

      throw new Error(`Video dimensions unavailable: ${dimensions.width}x${dimensions.height}`);

    }



    removeStockVideoMeshes(vr);

    const left = makeEyeMesh(vr, cfg, "left", player);

    const right = makeEyeMesh(vr, cfg, "right", player);

    vr.scene.add(left);

    vr.scene.add(right);



    // Keep Stash's live references pointing at valid Three.js objects.

    vr.movieScreen = left;

    vr.movieGeometry = left.geometry;

    vr.movieMaterial = left.material;

    vr.movieScreenLeft = left;

    vr.movieScreenRight = right;



    state.appliedCount += 1;

    state.renderCount += 1;

    state.activeType = type;

    state.activeProjection = type;

    state.lastError = "";

    state.activeVRKey = vr;

    state.activeSourceKey = sourceSignature(vr, player);

    if (!silent) message(`Applied ${type}`);

    debug("renderCustom", type, state.activeSourceKey);

    return true;

  }



  function sourceSignature(vr, player) {

    const { width, height } = getDimensions(vr, player);

    const label = getSourceLabel(getSourceURL(vr, player));

    return `${label}|${width}x${height}`;

  }



  function sourceContextKey(sceneId = state.sceneId) {

    const player = getPlayer();

    const vr = getVR(player);

    const url = getSourceURL(vr, player);

    return `${sceneId || ""}|${url || sourceSignature(vr, player)}`;

  }



  function markManualOverride(type) {

    if (state.autoInFlight) return;

    state.manualOverrideKey = sourceContextKey();

    debug("manual override", { type, key: state.manualOverrideKey });

  }



  function customMeshesPresent(vr) {

    if (!vr?.scene) return false;

    let left = false;

    let right = false;

    vr.scene.traverse?.((obj) => {

      if (!obj?.userData?.stashFisheyeVRP) return;

      if (obj.userData.stashFisheyeVRPType === "left") left = true;

      if (obj.userData.stashFisheyeVRPType === "right") right = true;

    });

    return left && right;

  }



  function restoreNativeVR(menuPlugin, type = "180 LR") {

    const original = menuPlugin?.[PATCH_KEY]?.originalLoadVR;

    if (typeof original !== "function") throw new Error("Original Stash loadVR() is unavailable");

    selectXR(type);

    state.activeType = null;

    state.activeProjection = type;

    state.activeSourceKey = "";

    state.activeVRKey = null;

    return original.call(menuPlugin, type);

  }



  function scheduleRecovery(delay = 120) {

    clearTimeout(state.recoveryTimer);

    state.recoveryTimer = setTimeout(() => {

      try {

        recoverActiveProjection();

      } catch (e) {

        setError("recoverActiveProjection", e);

      }

    }, delay);

  }



  function recoverActiveProjection() {

    if (preferXR()) return false;

    if (!state.activeType) return false;

    const player = getPlayer();

    const vr = getVR(player);

    if (!player || !vr) return false;

    const sig = sourceSignature(vr, player);

    const needsNewVR = state.activeVRKey !== vr;

    const needsNewSource = state.activeSourceKey !== sig;

    const needsMeshes = !customMeshesPresent(vr);

    if (needsNewVR || needsNewSource || needsMeshes) {

      debug("recover", { needsNewVR, needsNewSource, needsMeshes, sig });

      return renderCustom(vr, state.activeType, player, { silent: true });

    }

    return true;

  }



  function bindLifecycle(player) {

    if (!player || player.__stashFisheyeVRPLifecycleBound) return;

    const handler = () => scheduleRecovery(80);

    const playHandler = () => scheduleAutoSelect(100);

    try {

      player.on?.("loadedmetadata", handler);

      player.on?.("loadstart", handler);

      player.on?.("canplay", handler);

      player.on?.("durationchange", handler);

      player.on?.("play", playHandler);

      player.__stashFisheyeVRPLifecycleBound = true;

      player.__stashFisheyeVRPLifecycleHandler = handler;

      player.__stashFisheyeVRPPlayHandler = playHandler;

    } catch (e) {

      setError("bindLifecycle", e);

    }



    const video = getVideo(getVR(player), player);

    if (video && !video.__stashFisheyeVRPLifecycleBound) {

      try {

        ["loadedmetadata", "loadstart", "emptied", "durationchange"].forEach((event) => {

          video.addEventListener?.(event, handler);

        });

        video.addEventListener?.("play", playHandler);

        video.__stashFisheyeVRPLifecycleBound = true;

        video.__stashFisheyeVRPLifecycleHandler = handler;

        video.__stashFisheyeVRPPlayHandler = playHandler;

      } catch (e) {

        setError("bindVideoLifecycle", e);

      }

    }

  }



  function unbindLifecycle(player) {

    if (!player?.__stashFisheyeVRPLifecycleBound) return;

    const handler = player.__stashFisheyeVRPLifecycleHandler;

    const playHandler = player.__stashFisheyeVRPPlayHandler;

    try {

      player.off?.("loadedmetadata", handler);

      player.off?.("loadstart", handler);

      player.off?.("canplay", handler);

      player.off?.("durationchange", handler);

      player.off?.("play", playHandler);

    } catch (_) {}

    delete player.__stashFisheyeVRPLifecycleBound;

    delete player.__stashFisheyeVRPLifecycleHandler;

    delete player.__stashFisheyeVRPPlayHandler;



    const video = getVideo(getVR(player), player);

    if (video?.__stashFisheyeVRPLifecycleBound) {

      const videoHandler = video.__stashFisheyeVRPLifecycleHandler;

      const videoPlayHandler = video.__stashFisheyeVRPPlayHandler;

      try {

        ["loadedmetadata", "loadstart", "emptied", "durationchange"].forEach((event) => {

          video.removeEventListener?.(event, videoHandler);

        });

        video.removeEventListener?.("play", videoPlayHandler);

      } catch (_) {}

      delete video.__stashFisheyeVRPLifecycleBound;

      delete video.__stashFisheyeVRPLifecycleHandler;

      delete video.__stashFisheyeVRPPlayHandler;

    }

  }



  function addItems(menu) {

    if (!menu || !Array.isArray(menu.items)) return;

    const ItemClass = menu.items[0]?.constructor;

    if (!ItemClass) throw new Error("Could not obtain Stash VRMenuItem constructor");



    for (const type of TYPES) {

      if (menu.items.some((item) => item?.type === type)) continue;

      const item = new ItemClass(menu, type);

      item.on?.("selected", () => menu.onSelected?.(item));

      menu.items.push(item);

    }



    menu.items.sort((a, b) => {

      const at = String(a?.type ?? "");

      const bt = String(b?.type ?? "");

      const aOff = at.localeCompare("Off", undefined, { sensitivity: "base" }) === 0;

      const bOff = bt.localeCompare("Off", undefined, { sensitivity: "base" }) === 0;

      if (aOff && !bOff) return 1;

      if (!aOff && bOff) return -1;

      return at.localeCompare(bt, undefined, { numeric: true, sensitivity: "base" });

    });

    menu.update?.();

  }



  function patchMenu(menuPlugin, player) {

    const menu = menuPlugin?.menu;

    if (!menu) return;

    state.menu = menu;

    addItems(menu);



    // Keep exactly one wrapper around Stash's original loadVR(). On plugin

    // reload, reuse the original function saved by the first install and

    // replace the wrapper so the newest code/configuration is always active.

    const existing = menuPlugin[PATCH_KEY];

    const originalLoadVR = existing?.originalLoadVR || menuPlugin.loadVR;

    if (typeof originalLoadVR !== "function") {

      throw new Error("Stash VR menu loadVR() unavailable");

    }



    const patch = {

      patched: true,

      originalLoadVR,

      version: VERSION,

    };

    menuPlugin[PATCH_KEY] = patch;



    menuPlugin.loadVR = async function patchedLoadVR(type) {

      if (!state.autoInFlight) markManualOverride(type);

      selectXR(type);
      // loadVR is also called programmatically: keep the stock click guard in sync.
      menu.selectedType=type;
      for(const item of menu.items||[])item.selected?.(item.type===type);

      if (preferXR() && (CUSTOM[type] || NATIVE_AUTO_TYPES.has(type))) {

        state.activeType = null;

        state.activeProjection = type;

        state.lastError = "";

        return true;

      }



      if (!CUSTOM[type]) {

        state.activeType = null;

        state.activeProjection = type;

        state.activeSourceKey = "";

        state.activeVRKey = null;

        try {

          const result = patch.originalLoadVR.call(this, type);

          await Promise.resolve(result);

          state.activeProjection = type;

          state.lastError = "";

          if (!state.autoInFlight) message(`Applied native ${type}`, false, 3000);

          return result;

        } catch (e) {

          const err = setError(`native loadVR(${type})`, e);

          message(err, true, 9000);

          return undefined;

        }

      }



      const currentPlayer = getPlayer() || player;

      if (!currentPlayer) {

        const err = setError(`custom loadVR(${type})`, new Error("Stash VR player unavailable"));

        message(err, true, 9000);

        return undefined;

      }

      state.player = currentPlayer;



      try {

        const stockResult = patch.originalLoadVR.call(this, "180 LR");

        await Promise.resolve(stockResult);

        const readyVR = await waitForRenderableVR(currentPlayer, getVR(currentPlayer), CONFIG.initialProbeTimeoutMs);

        state.vr = readyVR;

        bindLifecycle(currentPlayer);

        return renderCustom(readyVR, type, currentPlayer);

      } catch (e) {

        const err = setError(`custom loadVR(${type})`, e);

        message(err, true, 9000);

        return undefined;

      }

    };;

  }



  function inferProjectionFromFilename(label) {

    const name = String(label || "").toLowerCase();

    const has = (tokens) => tokens.some((token) => new RegExp(`(^|[._-])${token}([._-]|$)`, "i").test(name));

    if (has(["rf52", "cuv"])) return "190 LR RF52";

    if (has(["mkx220"])) return "220 LR MKX220";

    if (has(["vrca220", "vrcax220"])) return "220 LR VRCA220";

    if (has(["mkx200", "mkx200raw"])) return "200 LR";

    if (has(["fisheye190"])) return "190 LR";

    if (has(["fisheye"])) return "190 LR";

    return "";

  }



  function sync() {

    setSceneContextFromPath();

    const player = getPlayer();

    if (!player) return;

    state.player = player;

    const vr = getVR(player);

    if (vr) state.vr = vr;

    bindLifecycle(player);

    const menuPlugin = getMenu(player);

    if (menuPlugin) patchMenu(menuPlugin, player);



    const sourceLabel = getSourceLabel(getSourceURL(vr, player));

    state.lastSourceSuggestion = inferProjectionFromFilename(sourceLabel);



    if (state.activeType) recoverActiveProjection();

  }



  function diagnostics() {

    const player = state.player || getPlayer();

    const vr = state.vr || getVR(player);

    const dims = getDimensions(vr, player);

    const sourceLabel = getSourceLabel(getSourceURL(vr, player));

    const suggested = inferProjectionFromFilename(sourceLabel);

    const menuTypes = Array.isArray(state.menu?.items)

      ? state.menu.items.map((item) => String(item?.type ?? "")).filter(Boolean)

      : [];



    return [

      `${NAME} ${VERSION}`,

      `Player: ${!!player}`,

      `VR: ${!!vr}`,

      `Menu: ${!!state.menu}`,

      `Video: ${dims.width}x${dims.height}`,

      `Source: ${sourceLabel}`,

      `Filename suggestion: ${suggested || ""}`,

      `Scene ID: ${state.sceneId || ""}`,

      `Scene tags: ${state.sceneTags.join(", ")}`,

      `Auto-select target: ${state.sceneAutoTarget || ""}`,

      `Auto-select status: ${state.sceneTagStatus || ""}`,

      `Auto-select enabled: ${CONFIG.autoSelect.enabled}`,

      `Active projection: ${state.activeProjection || state.activeType || ""}`,

      `Quest WebXR selection path: ${preferXR()}`,

      `XR selected projection: ${xrSnapshot().type || ""}`,

      `Manual override key: ${state.manualOverrideKey || ""}`,

      `RF52 mask: ${CONFIG.rf52.lensMask8000x4000Start.toFixed(3)} / ${CONFIG.rf52.lensMask8000x4000End.toFixed(3)}`,

      `Custom meshes present: ${customMeshesPresent(vr)}`,

      `Applied: ${state.appliedCount}`,

      `Renders: ${state.renderCount}`,

      `Last message: ${state.lastMessage}`,

      `Last error: ${state.lastError}`,

      `Menu entries: ${menuTypes.join(" | ")}`,

    ].join("\n");

  }



  function copyDiagnostics() {

    const text = diagnostics();

    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);

    return Promise.reject(new Error("Clipboard API unavailable"));

  }



  function apply(type) {

    if (!CUSTOM[type]) return Promise.reject(new Error(`Unknown projection: ${type}`));

    const player = getPlayer();

    const menuPlugin = getMenu(player);

    if (!player || !menuPlugin) return Promise.reject(new Error("Stash VR player/menu unavailable"));

    try {

      menuPlugin.loadVR(type);

      return Promise.resolve(true);

    } catch (e) {

      return Promise.reject(e);

    }

  }



  function restoreNative(type = "180 LR") {

    const player = getPlayer();

    const menuPlugin = getMenu(player);

    if (!player || !menuPlugin) return Promise.reject(new Error("Stash VR player/menu unavailable"));

    try {

      restoreNativeVR(menuPlugin, type);

      message(`Restored native ${type}`);

      return Promise.resolve(true);

    } catch (e) {

      return Promise.reject(e);

    }

  }



  function setDebug(enabled) {

    CONFIG.debug = !!enabled;

    return CONFIG.debug;

  }



  function bindLocationEvents() {

    try {

      const eventApi = api()?.Event;

      const previous = window[LOCATION_EVENT_KEY];

      if (previous && eventApi?.removeEventListener) {

        eventApi.removeEventListener("stash:location", previous);

      }

      const handler = (event) => {

        const pathname = event?.detail?.data?.location?.pathname || getCurrentPathname();

        setSceneContextFromPath(pathname);

        scheduleAutoSelect(250);

      };

      if (eventApi?.addEventListener) {

        eventApi.addEventListener("stash:location", handler);

        window[LOCATION_EVENT_KEY] = handler;

      }

    } catch (e) {

      setError("bindLocationEvents", e);

    }

  }



  // WebXR consumes the same generator without depending on Stash's Three.js

  // version, live materials, or GPU resources. The screen path is unchanged.

  function createXRGeometry(type, eye, width, height) {

    if (!CUSTOM[type] || !["left", "right"].includes(eye)) throw new Error("Unsupported XR projection/eye");

    class Attribute {

      constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; }

    }

    class Geometry {

      constructor() { this.attributes = {}; }

      setAttribute(name, attribute) { this.attributes[name] = attribute; }

    }

    const geometry = makeFisheyeBufferGeometry(

      { videoWidth: width, videoHeight: height }, CUSTOM[type], eye, null,

      { BufferGeometryCtor: Geometry, BufferAttributeCtor: Attribute },

    );

    const result = Object.fromEntries(Object.entries(geometry.attributes).map(([key, attr]) => [key, attr.array]));

    if (CUSTOM[type].mode !== "rf52") {

      const offset = eye === "right" ? 0.5 : 0;

      for (let i = 0; i < result.uv.length; i += 2) result.uv[i] = offset + result.uv[i] * 0.5;

    }

    return result;

  }



  function prepareXRScene() {

    const sceneId = setSceneContextFromPath();

    // Visibility is independent of automatic projection selection and playback.

    // An error stays hidden until reload/navigation; don't retry every UI tick.

    if (sceneId && !state.sceneTagStatus.startsWith("error:")) return ensureSceneTags(sceneId);

  }



  function xrSnapshot() {

    setSceneContextFromPath();

    const player = getPlayer();

    // Prefer the current player's element over any old videojs-vr reference.

    const video = player?.el?.()?.querySelector?.("video") || getVideo(getVR(player), player);

    const selected = state.xrSelection?.context === xrContext() ? state.xrSelection.type : null;

    const type = selected || (CONFIG.autoSelect.enabled && state.sceneTagStatus === "ready" ? state.sceneAutoTarget : null);

    return {

      sceneId: state.sceneId, title: state.sceneTitle || "",

      player, video, type, tagStatus: state.sceneTagStatus,

      tags: [...state.sceneTags],

      context: `${getCurrentPathname()}|${video?.currentSrc || ""}`,

    };

  }



  window[RUNTIME_KEY] = {

    version: VERSION,

    config: CONFIG,

    custom: CUSTOM,

    state,

    refresh: sync,

    diagnostics,

    copyDiagnostics,

    apply,

    restoreNative,

    setDebug,

    autoSelect: autoSelectForCurrentScene,

    inferProjectionFromTags,

    createXRGeometry,

    selectXRProjection: type => { if (!CUSTOM[type] && !NATIVE_AUTO_TYPES.has(type)) throw new Error("Unsupported XR projection"); selectXR(type); markManualOverride(type); },

    xrSnapshot,
    desktopContext(){const player=getPlayer(),vr=getVR(player);return vr?.renderer&&vr?.camera?{vr,player}:null;},
    thumbnailView(){
      const managed=window.__sfvrpDesktopZoom?.capture();if(managed)return managed;
      const camera=(state.vr||getVR(getPlayer()))?.camera;
      if(!camera)return null;
      camera.updateMatrixWorld?.();const m=camera.matrixWorld?.elements,p=camera.projectionMatrix?.elements;
      if(!m||!p||![...m,...p].every(Number.isFinite))throw Error('Current player camera is unavailable.');
      return {basis:[m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]],span:[1/p[0],1/p[5]],origin:[m[12]/256,m[13]/256,m[14]/256],kind:'desktop',zoom:1};
    },

    prepareXRScene,
    setShoulderProtection(enabled){
      CONFIG.shoulderProtection=!!enabled;
      if(!preferXR()&&state.activeType&&CUSTOM[state.activeType]&&state.vr)renderCustom(state.vr,state.activeType,getPlayer(),{silent:true});
    },
    selectDesktopProjection(type){const p=getPlayer(),menu=getMenu(p);if(!menu)throw Error('Player projection menu unavailable');return menu.loadVR(type);},

  };



  bindLocationEvents();

  setSceneContextFromPath();



  // A version-independent patch record prevents wrapper stacking and lets a

  // plugin reload replace an older wrapper with the newest implementation.

  const start = Date.now();

  const probe = setInterval(() => {

    try {

      sync();

      const player = getPlayer();

      if (player && player.paused?.() === false) scheduleAutoSelect(120);

    } catch (e) {

      setError("initial sync", e);

    }

    if (Date.now() - start > CONFIG.initialProbeTimeoutMs) clearInterval(probe);

  }, CONFIG.initialProbeMs);



  setInterval(() => {

    try { sync(); } catch (e) { setError("sync", e); }

  }, CONFIG.syncIntervalMs);



  console.info(`[${NAME} ${VERSION}] Loaded`);

})();







