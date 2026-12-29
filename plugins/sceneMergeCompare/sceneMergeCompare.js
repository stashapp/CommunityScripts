(function () {
  "use strict";

  const PluginApi = window.PluginApi;
  const React = PluginApi.React;
  const h = React.createElement;

  // Thresholds (inclusive) for the hamming distance between PHashes, matching
  // the PHash Compare plugin.
  const CLOSE = 4;
  const NEAR = 8;

  function getPhash(file) {
    const fp = (file.fingerprints || []).find((f) => f.type === "phash");
    return fp ? fp.value : undefined;
  }

  // PHashes are hex strings with leading zeros stripped, so compare them as
  // numbers rather than character by character.
  function hammingDistance(a, b) {
    let x = BigInt("0x" + a) ^ BigInt("0x" + b);
    let count = 0;
    while (x > 0n) {
      count += Number(x & 1n);
      x >>= 1n;
    }
    return count;
  }

  function distanceClass(d) {
    if (d === 0) return "identical";
    if (d <= CLOSE) return "close";
    if (d <= NEAR) return "near";
    return "far";
  }

  function fileName(path) {
    return path.split(/[\\/]/).pop();
  }

  function formatSeconds(s) {
    const abs = Math.abs(s);
    const sign = s > 0 ? "+" : s < 0 ? "−" : "±";
    if (abs < 60) {
      return `${sign}${abs.toFixed(1)} s`;
    }
    const m = Math.floor(abs / 60);
    const rest = (abs - m * 60).toFixed(1).padStart(4, "0");
    return `${sign}${m}:${rest}`;
  }

  // Compares every file of every source scene with the destination's primary
  // file.
  function summarize(dest, sources) {
    const primary = dest.files[0];
    const result = {
      primary,
      fileCount: 0,
      missingPhash: 0,
      phash: undefined, // { distance, file }
      duration: undefined, // { diff, file }
    };
    if (!primary) {
      return result;
    }

    const destPhash = getPhash(primary);
    sources.forEach((scene) => {
      scene.files.forEach((file) => {
        result.fileCount++;

        const diff = (file.duration || 0) - (primary.duration || 0);
        if (!result.duration || Math.abs(diff) > Math.abs(result.duration.diff)) {
          result.duration = { diff, file };
        }

        const phash = getPhash(file);
        if (!destPhash || !phash) {
          result.missingPhash++;
          return;
        }
        let distance;
        try {
          distance = hammingDistance(destPhash, phash);
        } catch (e) {
          result.missingPhash++;
          return;
        }
        if (!result.phash || distance > result.phash.distance) {
          result.phash = { distance, file };
        }
      });
    });
    return result;
  }

  function renderSummary(s) {
    if (!s.primary) {
      return h("div", { className: "text-muted" }, "The destination scene has no files.");
    }
    if (s.fileCount === 0) {
      return h("div", { className: "text-muted" }, "The source scenes have no files.");
    }

    let phashValue;
    if (!getPhash(s.primary)) {
      phashValue = h("span", { className: "text-muted" }, "Destination primary file has no PHash");
    } else if (!s.phash) {
      phashValue = h("span", { className: "text-muted" }, "No source file has a PHash");
    } else {
      phashValue = h(
        React.Fragment,
        null,
        h("span", {
          className: `scene-merge-compare-square ${distanceClass(s.phash.distance)}`,
        }),
        s.phash.distance === 0 ? "0 (identical)" : String(s.phash.distance),
        s.phash.distance > 0 &&
          h("div", { className: "worst-file" }, fileName(s.phash.file.path))
      );
    }

    const missingNote =
      getPhash(s.primary) && s.missingPhash > 0
        ? h(
            "div",
            { className: "worst-file" },
            `${s.missingPhash} of ${s.fileCount} source files have no PHash`
          )
        : null;

    return h(
      "dl",
      null,
      h("dt", null, "Max PHash distance"),
      h("dd", null, phashValue, missingNote),
      h("dt", null, "Max length difference"),
      h(
        "dd",
        null,
        formatSeconds(s.duration.diff),
        s.duration.diff !== 0 &&
          h("div", { className: "worst-file" }, fileName(s.duration.file.path))
      )
    );
  }

  // Loads the selected scenes and shows how their files compare with the
  // destination's primary file.
  function MergeCompareSummary({ destId, sourceIds }) {
    const [state, setState] = React.useState({ loading: true });
    const key = [destId].concat(sourceIds).join(",");

    React.useEffect(() => {
      let cancelled = false;
      setState({ loading: true });

      const ids = [destId].concat(sourceIds).map((id) => parseInt(id, 10));
      PluginApi.utils.StashService.queryFindFullScenesByID(ids)
        .then((res) => {
          if (cancelled) return;
          const scenes = res.data.findScenes.scenes;
          const dest = scenes.find((s) => s.id === destId);
          const sources = scenes.filter((s) => s.id !== destId);
          setState({ dest, sources });
        })
        .catch((error) => {
          if (!cancelled) setState({ error });
        });

      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    let body;
    if (state.loading) {
      body = h("div", { className: "text-muted" }, "Comparing files…");
    } else if (state.error) {
      body = h("div", { className: "text-danger" }, `Could not load scenes: ${state.error.message || state.error}`);
    } else if (!state.dest) {
      body = null;
    } else {
      body = renderSummary(summarize(state.dest, state.sources));
    }

    return h("div", { className: "scene-merge-compare" }, body);
  }

  // The modal's scene pickers are the elements with `values`, `onSelect` and
  // `excludeIds` props; the source picker is the multi-select one.
  function findPickers(node, found) {
    if (Array.isArray(node)) {
      node.forEach((n) => findPickers(n, found));
      return found;
    }
    if (!React.isValidElement(node) || !node.props) {
      return found;
    }
    const p = node.props;
    if (Array.isArray(p.values) && typeof p.onSelect === "function" && "excludeIds" in p) {
      if (p.isMulti) {
        found.sources = p.values;
      } else {
        found.dest = p.values;
      }
      return found;
    }
    if (p.children !== undefined) {
      findPickers(p.children, found);
    }
    return found;
  }

  // After functions get the component's arguments followed by its result. React
  // passes function components a second argument besides props, so the result
  // is the last argument rather than the second.
  function lastOf(args) {
    return args[args.length - 1];
  }

  PluginApi.patch.after("SceneMergeModal", function (props, ...rest) {
    const result = lastOf(rest);
    if (!React.isValidElement(result)) {
      return result;
    }

    // Only the first step of the merge shows the pickers.
    const pickers = findPickers(result, {});
    if (!pickers.sources || !pickers.dest) {
      return result;
    }

    const destId = pickers.dest[0] && pickers.dest[0].id;
    const sourceIds = pickers.sources.map((s) => s.id);
    if (!destId || sourceIds.length === 0) {
      return result;
    }

    return React.cloneElement(
      result,
      undefined,
      result.props.children,
      h(MergeCompareSummary, {
        key: "scene-merge-compare",
        destId,
        sourceIds,
      })
    );
  });
})();
