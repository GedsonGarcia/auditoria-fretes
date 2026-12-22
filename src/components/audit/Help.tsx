import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { helpFor } from "@/lib/field-help";

/**
 * Ícone "?" de ajuda. O texto aparece num balão ao passar o mouse, ao focar pelo teclado ou
 * ao tocar (celular). O balão é desenhado uma vez só, pelo <HelpTooltipHost />.
 */
export function Help({ text }: { text: string }) {
  if (!text) return null;
  return (
    <i
      className="aj"
      tabIndex={0}
      role="button"
      aria-label={`Ajuda: ${text}`}
      data-tip={text}
      onClick={(e) => {
        // Dentro de <label>, o clique não deve focar o campo nem abrir o select.
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      ?
    </i>
  );
}

/** Rótulo com o "?" quando há texto de ajuda para ele no dicionário (ou passado em `help`). */
export function HelpLabel({ label, help }: { label: string; help?: string }) {
  const text = help ?? helpFor(label);
  return (
    <>
      {label}
      {text && <Help text={text} />}
    </>
  );
}

/** Balão único de ajuda, ligado por delegação a todos os ícones `.aj[data-tip]` da página. */
export function HelpTooltipHost() {
  const [tip, setTip] = useState<{
    text: string;
    x: number;
    y: number;
    ax: number;
    up: boolean;
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const show = (el: HTMLElement) => {
      anchor.current = el;
      const b = el.getBoundingClientRect();
      setTip({
        text: el.dataset["tip"] ?? "",
        x: b.left + b.width / 2,
        y: b.bottom,
        ax: b.top,
        up: false,
      });
    };
    const hide = () => {
      anchor.current = null;
      setTip(null);
    };
    const target = (e: Event) =>
      e.target instanceof Element
        ? (e.target.closest(".aj[data-tip]") as HTMLElement | null)
        : null;
    const over = (e: Event) => {
      const el = target(e);
      if (el) show(el);
    };
    const out = (e: Event) => {
      if (target(e)) hide();
    };
    const click = (e: Event) => {
      const el = target(e);
      if (el) {
        if (anchor.current === el) hide();
        else show(el);
      } else if (anchor.current) hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("focusin", over);
    document.addEventListener("focusout", out);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("focusin", over);
      document.removeEventListener("focusout", out);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  // Posiciona depois de medir o balão: abaixo do ícone, ou acima se não couber.
  const [pos, setPos] = useState<{ left: number; top: number; arrow: number; up: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!tip || !box.current) {
      setPos(null);
      return;
    }
    const w = box.current.offsetWidth;
    const h = box.current.offsetHeight;
    const left = Math.min(Math.max(8, tip.x - 24), window.innerWidth - w - 8);
    let top = tip.y + 10;
    let up = false;
    if (top + h > window.innerHeight - 8) {
      top = tip.ax - h - 10;
      up = true;
    }
    setPos({ left, top, arrow: tip.x - left - 5, up });
  }, [tip]);

  if (!tip || typeof document === "undefined") return null;
  const host = document.querySelector(".app.dash") ?? document.body;
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      className={`help-tip ${pos?.up ? "up" : ""}`}
      style={{
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        ["--ax" as string]: `${pos?.arrow ?? 20}px`,
      }}
    >
      {tip.text}
    </div>,
    host,
  );
}
