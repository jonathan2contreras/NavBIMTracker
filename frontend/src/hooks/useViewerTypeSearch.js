import { useCallback, useEffect, useRef, useState } from "react";

export default function useViewerTypeSearch({ iframeRef, sendCmd, loading, error, viewerKey }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState(null);
  const [searching, setSearching] = useState(false);
  const queryRef = useRef("");
  useEffect(() => {
    const receive = (event) => {
      if (event.source !== iframeRef.current?.contentWindow || typeof event.data !== "string") return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message || message.type !== "typeHighlight" || message.code !== queryRef.current) return;
      setResult(message.code ? { code: message.code, count: message.count, visible: message.visible } : null);
      setSearching(false);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [iframeRef]);
  useEffect(() => {
    setResult(null);
    setSearching(false);
    if (!loading && !error && queryRef.current) {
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
  const onSubmit = (event) => {
    event.preventDefault();
    const code = value.trim().toUpperCase();
    if (!code || loading || error) return;
    queryRef.current = code;
    setValue(code);
    setResult(null);
    setSearching(true);
    sendCmd("highlightType", [code]);
  };
  const onChange = (next) => { if (!next.trim()) onClear(); else setValue(next); };
  return { value, result, searching, onChange, onSubmit, onClear, disabled: loading || !!error };
}
