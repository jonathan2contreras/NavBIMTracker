import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export default function useViewerTypeSearch({ iframeRef, sendCmd, loading, error, viewerKey }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState(null);
  const [searching, setSearching] = useState(false);
  const [types, setTypes] = useState([]);
  const queryRef = useRef("");

  useEffect(() => {
    const receive = (event) => {
      if (event.source !== iframeRef.current?.contentWindow || typeof event.data !== "string") return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message) return;
      if (message.type === "types") {
        setTypes(Array.isArray(message.items) ? message.items : []);
        return;
      }
      if (message.type !== "typeHighlight" || message.code !== queryRef.current) return;
      setResult(message.code ? { code: message.code, count: message.count, visible: message.visible } : null);
      setSearching(false);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [iframeRef]);

  useEffect(() => {
    setTypes([]);
    setResult(null);
    setSearching(false);
    if (loading || error) return;
    sendCmd("listTypes");
    if (queryRef.current) {
      setSearching(true);
      sendCmd("highlightType", [queryRef.current]);
    }
  }, [loading, error, viewerKey, sendCmd]);

  const onClear = useCallback(() => {
    queryRef.current = "";
    setValue("");
    setResult(null);
    setSearching(false);
    sendCmd("highlightType", [""]);
  }, [sendCmd]);

  const searchCode = useCallback((code) => {
    const next = String(code || "").trim().toUpperCase();
    if (!next || loading || error) return;
    queryRef.current = next;
    setValue(next);
    setResult(null);
    setSearching(true);
    sendCmd("highlightType", [next]);
  }, [sendCmd, loading, error]);

  const onSubmit = (event) => {
    event.preventDefault();
    searchCode(value.trim());
  };

  const onChange = (next) => { if (!next.trim()) onClear(); else setValue(next); };

  const suggestions = useMemo(() => {
    const query = value.trim().toUpperCase();
    const seen = new Set();
    const out = [];
    for (const t of types) {
      const code = String(t?.code || "").trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      if (query && !code.includes(query)) continue;
      seen.add(code);
      out.push({ ...t, code });
      if (out.length >= 300) break;
    }
    return out;
  }, [types, value]);

  return {
    value,
    result,
    searching,
    suggestions,
    onChange,
    onSubmit,
    onClear,
    searchCode,
    disabled: loading || !!error,
  };
}
