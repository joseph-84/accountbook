"use client";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Past } from "@/lib/ledger";
import { call, won } from "./client";

/** 적요 입력칸. 입력하면 비슷한 지난 내역을, 위·아래 키나 버튼을 누르면 목록을 연다. */
export default function DescriptionInput({ value, onChange, onPick }: { value: string; onChange: (v: string) => void; onPick: (p: Past) => void }) {
  const [past, setPast] = useState<Past[] | null>(null);
  const [failed, setFailed] = useState("");
  /** typed: 글자로 거른 목록, all: 전체 최근 목록 */
  const [open, setOpen] = useState<"typed" | "all" | null>(null);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let live = true;
    call<{ entries: Past[] }>("GET", "/api/history").then((r) => live && setPast(r.entries), (e) => live && setFailed((e as Error).message));
    return () => { live = false; };
  }, []);

  const matches = useMemo(() => {
    const k = value.trim().toLowerCase(), all = past ?? [];
    if (!k) return all;
    const starts = all.filter((p) => p.description.toLowerCase().startsWith(k));
    return [...starts, ...all.filter((p) => !starts.includes(p) && `${p.description}\n${p.merchant}`.toLowerCase().includes(k))];
  }, [past, value]);
  const items = (open === "all" && !matches.length ? past ?? [] : matches).slice(0, 50);
  const shown = open === "all" || (open === "typed" && value.trim() !== "" && items.length > 0);

  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active]);
  const close = () => { setOpen(null); setActive(-1); };
  const pick = (p: Past) => { close(); onPick(p); input.current?.focus(); };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown) { setOpen("all"); setActive(e.key === "ArrowDown" ? 0 : items.length - 1); return; }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (items.length ? (a < 0 ? (step > 0 ? 0 : items.length - 1) : (a + step + items.length) % items.length) : -1));
    } else if (e.key === "Enter" && shown && active >= 0 && items[active]) { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape" && shown) { e.preventDefault(); e.stopPropagation(); close(); }
  };

  return (
    <div className="combo" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) close(); }}>
      <label htmlFor="ed-desc">적요</label>
      <div className="combo-row">
        <input id="ed-desc" ref={input} required maxLength={200} autoComplete="off" value={value} role="combobox" aria-expanded={shown} aria-controls="past-list" aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `past-${active}` : undefined} onKeyDown={onKeyDown}
          onChange={(e) => { onChange(e.target.value); setOpen("typed"); setActive(-1); }} />
        <button type="button" className="secondary" aria-expanded={shown} onClick={() => (shown ? close() : (setOpen("all"), setActive(-1)))}>지난 내역</button>
      </div>
      {shown && (items.length ? (
        <ul id="past-list" role="listbox" aria-label="지난 내역" className="past" ref={list}>
          {items.map((p, i) => (
            <li key={i} id={`past-${i}`} role="option" aria-selected={i === active} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
              <span className="what"><b>{p.description}</b><small>{[p.category, p.merchant, p.card, p.date].filter(Boolean).join(" · ")}</small></span>
              <span className={p.type === "income" ? "amount in" : "amount"}>{p.type === "income" ? "+" : ""}{won(p.amount)}</span>
            </li>))}
        </ul>
      ) : <p id="past-list" className="past none" role="status">{failed || (past ? "지난 내역이 없습니다." : "불러오는 중…")}</p>)}
    </div>
  );
}
