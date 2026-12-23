(function () {
  "use strict";

  var SETTING_ID = "plugin-defaultDataForPath-jsonData";
  var h = PluginApi.React.createElement;
  var useRef = PluginApi.React.useRef;

  var COLORS = {
    key: "#9cdcfe",
    string: "#ce9178",
    number: "#b5cea8",
    literal: "#569cd6",
    punct: "#d4d4d4",
  };

  var DEFAULT_VALUE = JSON.stringify(
    [
      {
        name: "OPTIONAL NAME - NOT USED IN SCRIPT",
        paths: [
          "C:\\Users\\UserName\\Desktop\\NOTPORN\\Brazzers",
          "D:\\SecretStorage\\Porn\\Brazzers",
        ],
        studio: "Brazzers",
        tags: ["Default_Data_For_Path_Tagged"],
      },
    ],
    null,
    2
  );

  var TOKEN_RE =
    /("(?:\\.|[^"\\])*"(\s*:)?)|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}\[\],:])/g;

  var sharedStyle = {
    gridArea: "1 / 1",
    width: "100%",
    margin: 0,
    padding: "0.375rem 0.75rem",
    border: "1px solid #394b59",
    borderRadius: "4px",
    fontFamily: "SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "13px",
    lineHeight: "1.5",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
    overflow: "auto",
    boxSizing: "border-box",
    minHeight: "400px",
  };

  function highlight(text) {
    var nodes = [];
    var last = 0;
    var m;
    var i = 0;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(text)) !== null) {
      if (m.index > last) nodes.push(text.slice(last, m.index));
      var color = COLORS.punct;
      if (m[1]) color = m[2] ? COLORS.key : COLORS.string;
      else if (m[3]) color = COLORS.literal;
      else if (m[4]) color = COLORS.number;
      nodes.push(h("span", { key: i++, style: { color: color } }, m[0]));
      last = TOKEN_RE.lastIndex;
    }
    if (last < text.length) nodes.push(text.slice(last));
    // trailing newline keeps the overlay height in sync with the textarea
    nodes.push("\n");
    return nodes;
  }

  function JsonTextarea(props) {
    var preRef = useRef(null);

    function onScroll(e) {
      if (preRef.current) {
        preRef.current.scrollTop = e.currentTarget.scrollTop;
        preRef.current.scrollLeft = e.currentTarget.scrollLeft;
      }
    }

    return h(
      "div",
      { style: { display: "grid" } },
      h(
        "pre",
        {
          ref: preRef,
          "aria-hidden": "true",
          style: Object.assign({}, sharedStyle, {
            gridArea: "1 / 1",
            color: COLORS.punct,
            pointerEvents: "none",
            overflow: "hidden",
            margin: 0,
          }),
        },
        highlight(props.value)
      ),
      h("textarea", {
        value: props.value,
        rows: 20,
        spellCheck: false,
        onScroll: onScroll,
        onChange: function (e) {
          props.setValue(e.currentTarget.value);
        },
        style: Object.assign({}, sharedStyle, {
          color: "transparent",
          background: "transparent",
          caretColor: "#fff",
          resize: "vertical",
          tabSize: 2,
          outline: "none",
          position: "relative",
        }),
      })
    );
  }

  PluginApi.patch.instead("StringSetting", function (props) {
    var Original = arguments[arguments.length - 1];
    if (props.id !== SETTING_ID) {
      return h(Original, props);
    }

    var value = props.value ? props.value : DEFAULT_VALUE;

    return h(
      PluginApi.components.ModalSetting,
      Object.assign({}, props, {
        value: value,
        renderField: function (current, setValue) {
          return h(JsonTextarea, {
            value: current || "",
            setValue: setValue,
          });
        },
        renderValue: function (v) {
          if (!props.value) return h("span", null, "Default template (not saved)");
          return h("span", null, v);
        },
      })
    );
  });
})();
