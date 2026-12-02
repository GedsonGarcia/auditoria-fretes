import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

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

/** Largura da faixa, em cada lateral da tabela, que rola sozinha ao passar o cursor. */
export const EDGE_ZONE = 72;
/** Velocidade máxima da rolagem automática (px por quadro, ~60 quadros/s). */
export const EDGE_MAX_SPEED = 18;

/**
 * Velocidade da rolagem automática para o cursor em `x`: negativa perto da borda esquerda,
 * positiva perto da direita, maior quanto mais perto da borda; zero no meio da tabela.
 */
export function edgeSpeed(x: number, left: number, right: number, zone = EDGE_ZONE): number {
  const width = right - left;
  if (width <= 0 || x < left || x > right) return 0;
  const z = Math.min(zone, width / 4);
  if (x < left + z) return -Math.ceil(EDGE_MAX_SPEED * ((left + z - x) / z));
  if (x > right - z) return Math.ceil(EDGE_MAX_SPEED * ((x - (right - z)) / z));
  return 0;
}

/** Altura do cabeçalho fixo da página (a barra do topo fica logo abaixo dele). */
function stickyHeaderHeight(): number {
  const header = document.querySelector(".topbar");
  if (!(header instanceof HTMLElement)) return 0;
  const position = getComputedStyle(header).position;
  return position === "sticky" || position === "fixed"
    ? Math.ceil(header.getBoundingClientRect().height)
    : 0;
}

/**
 * Área com rolagem horizontal no topo e no rodapé, sincronizadas nos dois sentidos.
 * A barra do topo fica fixa logo abaixo do cabeçalho da página (medido, não fixo em px)
 * enquanto a tabela está na tela, então continua acessível ao rolar até as últimas linhas.
 * Com o cursor perto da lateral esquerda ou direita da tabela, ela rola sozinha para aquele lado.
 */
export function DualScroll({ className, children }: { className?: string; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lock = useRef<unknown>(null);
  const speed = useRef(0);
  const frame = useRef<number | null>(null);
  const [width, setWidth] = useState(0);
  const [overflow, setOverflow] = useState(false);
  const [offset, setOffset] = useState(0);
  const [edge, setEdge] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.scrollWidth);
      setOverflow(el.scrollWidth > el.clientWidth + 1);
      setOffset(stickyHeaderHeight());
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
    const header = document.querySelector(".topbar");
    if (header) observer.observe(header);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [children]);

  const stopEdge = () => {
    speed.current = 0;
    setEdge(null);
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useEffect(() => stopEdge, []);

  const step = () => {
    const el = body.current;
    if (!el || speed.current === 0) return stopEdge();
    const before = el.scrollLeft;
    el.scrollLeft = before + speed.current;
    // Chegou ao fim daquele lado: para.
    if (el.scrollLeft === before) return stopEdge();
    frame.current = requestAnimationFrame(step);
  };

  const onMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    const el = body.current;
    if (!el || !overflow || event.buttons) return stopEdge();
    const rect = el.getBoundingClientRect();
    const next = edgeSpeed(event.clientX, rect.left, rect.right);
    const canMove =
      (next < 0 && el.scrollLeft > 0) ||
      (next > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    if (!next || !canMove) return stopEdge();
    speed.current = next;
    setEdge(next < 0 ? "left" : "right");
    if (frame.current === null) frame.current = requestAnimationFrame(step);
  };

  return (
    <>
      <div
        ref={top}
        className="table-scroll-top"
        aria-hidden="true"
        hidden={!overflow}
        style={{ top: offset }}
        onScroll={() => {
          if (top.current && body.current) syncScroll(top.current, body.current, lock, "top");
        }}
      >
        <div style={{ width }} />
      </div>
      <div
        ref={body}
        className={[className, edge ? `edge-scroll-${edge}` : ""].filter(Boolean).join(" ")}
        onMouseMove={onMouseMove}
        onMouseLeave={stopEdge}
        onScroll={() => {
          if (top.current && body.current) syncScroll(body.current, top.current, lock, "body");
        }}
      >
        {children}
      </div>
    </>
  );
}
