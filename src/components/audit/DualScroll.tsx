import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Copia a posição horizontal de uma barra para a outra. A barra que recebe a posição
 * dispara o próprio evento de rolagem; `lock` guarda quem está sendo sincronizado para
 * esse eco não voltar (sem laço nem saltos).
 */
export function syncScroll(
  from: { scrollLeft: number },
  to: { scrollLeft: number },
  lock: { current: unknown },
  self: unknown,
) {
  if (lock.current && lock.current !== self) {
    lock.current = null;
    return;
  }
  if (to.scrollLeft === from.scrollLeft) return;
  lock.current = self;
  to.scrollLeft = from.scrollLeft;
  // Se o destino já estava no limite e não disparou evento, libera na próxima pintura.
  if (typeof requestAnimationFrame === "function")
    requestAnimationFrame(() => {
      if (lock.current === self) lock.current = null;
    });
}

/**
 * Área com rolagem horizontal no topo e no rodapé, sincronizadas nos dois sentidos.
 * A barra do topo fica fixa logo abaixo do cabeçalho da página enquanto a tabela está na
 * tela, então continua acessível ao rolar até as últimas linhas. Só aparece quando o
 * conteúdo é mais largo que a área.
 */
export function DualScroll({ className, children }: { className?: string; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lock = useRef<unknown>(null);
  const [width, setWidth] = useState(0);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.scrollWidth);
      setOverflow(el.scrollWidth > el.clientWidth + 1);
      if (top.current && top.current.scrollLeft !== el.scrollLeft)
        top.current.scrollLeft = el.scrollLeft;
    };
    measure();
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined")
      return () => window.removeEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [children]);

  return (
    <>
      <div
        ref={top}
        className="table-scroll-top"
        aria-hidden="true"
        hidden={!overflow}
        onScroll={() => {
          if (top.current && body.current) syncScroll(top.current, body.current, lock, "top");
        }}
      >
        <div style={{ width }} />
      </div>
      <div
        ref={body}
        className={className}
        onScroll={() => {
          if (top.current && body.current) syncScroll(body.current, top.current, lock, "body");
        }}
      >
        {children}
      </div>
    </>
  );
}
