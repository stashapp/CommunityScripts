(function () {
  "use strict";

  const PluginApi = window.PluginApi;
  const React = PluginApi.React;
  const Toggle = PluginApi.libraries.Bootstrap.Accordion.Toggle;

  // Thresholds (inclusive) for the hamming distance between PHashes.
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

  function classify(primaryHash, hash) {
    if (!primaryHash || !hash) {
      return { cls: "unknown", title: "PHash not available for comparison" };
    }
    let d;
    try {
      d = hammingDistance(primaryHash, hash);
    } catch (e) {
      return { cls: "unknown", title: "Invalid PHash" };
    }
    const title =
      d === 0
        ? "PHash identical to primary file"
        : `PHash distance to primary file: ${d}`;
    if (d === 0) return { cls: "identical", title };
    if (d <= CLOSE) return { cls: "close", title };
    if (d <= NEAR) return { cls: "near", title };
    return { cls: "far", title };
  }

  // Recursively walk the rendered element tree, decorating the accordion
  // header of each file that has an entry in `info`.
  function decorate(node, info) {
    if (Array.isArray(node)) {
      return node.map((n) => decorate(n, info));
    }
    if (!React.isValidElement(node)) {
      return node;
    }

    if (node.type === Toggle && info.has(node.props.eventKey)) {
      const { cls, title } = info.get(node.props.eventKey);
      const square = React.createElement("span", {
        key: "phash-compare",
        className: `phash-compare-square ${cls}`,
        title,
      });
      return React.cloneElement(
        node,
        {
          className: [node.props.className, "phash-compare-header"]
            .filter(Boolean)
            .join(" "),
        },
        square,
        node.props.children
      );
    }

    const children = node.props && node.props.children;
    if (children === undefined) {
      return node;
    }
    const decorated = decorate(children, info);
    return Array.isArray(decorated)
      ? React.cloneElement(node, undefined, ...decorated)
      : React.cloneElement(node, undefined, decorated);
  }

  // After functions get the component's arguments followed by its result. React
  // passes function components a second argument besides props, so the result
  // is the last argument rather than the second.
  function lastOf(args) {
    return args[args.length - 1];
  }

  // Stash versions with the SceneFileInfoPanel.FileHeader patch point: add
  // the square in front of the file name.
  PluginApi.patch.after("SceneFileInfoPanel.FileHeader", function (props, ...rest) {
    const result = lastOf(rest);
    const files = (props.scene && props.scene.files) || [];
    if (files.length < 2 || props.file.id === files[0].id) {
      return result;
    }
    const { cls, title } = classify(getPhash(files[0]), getPhash(props.file));
    return React.createElement(
      "span",
      { className: "phash-compare-header" },
      React.createElement("span", { className: `phash-compare-square ${cls}`, title }),
      result
    );
  });

  // Older Stash versions: decorate the file headers by walking the element
  // tree that the whole panel renders.
  PluginApi.patch.after("SceneFileInfoPanel", function (props, ...rest) {
    const result = lastOf(rest);
    // The FileHeader patch above handles it. The component registers itself
    // when the panel's module loads, so this is known by the time it renders.
    if ((PluginApi.components || {})["SceneFileInfoPanel.FileHeader"]) {
      return result;
    }

    const files = (props.scene && props.scene.files) || [];
    if (files.length < 2) {
      return result;
    }

    const primaryHash = getPhash(files[0]);
    const info = new Map();
    files.slice(1).forEach((f) => info.set(f.id, classify(primaryHash, getPhash(f))));

    return decorate(result, info);
  });
})();
