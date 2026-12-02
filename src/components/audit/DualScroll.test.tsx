import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DualScroll, EDGE_MAX_SPEED, edgeSpeed, syncScroll } from "./DualScroll";

describe("Rolagem horizontal da relação de CT-es", () => {
  it("sincroniza nos dois sentidos sem devolver o eco (sem laço)", () => {
    const top = { scrollLeft: 0 };
    const body = { scrollLeft: 0 };
    const lock = { current: null as unknown };
    top.scrollLeft = 120;
    syncScroll(top, body, lock, "top");
    expect(body.scrollLeft).toBe(120);
    // O evento de rolagem gerado na tabela não volta para a barra do topo.
    top.scrollLeft = 130;
    syncScroll(body, top, lock, "body");
    expect(top.scrollLeft).toBe(130);
    expect(lock.current).toBeNull();
    // Rolagem feita pelo usuário na tabela passa para o topo.
    body.scrollLeft = 300;
    syncScroll(body, top, lock, "body");
    expect(top.scrollLeft).toBe(300);
  });

  it("rolar a tabela move a barra do topo", () => {
    const { container } = render(
      <DualScroll className="table-wrap">
        <table>
          <tbody>
            <tr>
              <td>CT-e</td>
            </tr>
          </tbody>
        </table>
      </DualScroll>,
    );
    const [topBar, wrap] = [...container.children] as HTMLDivElement[];
    wrap!.scrollLeft = 80;
    fireEvent.scroll(wrap!);
    expect(topBar!.scrollLeft).toBe(80);
    topBar!.scrollLeft = 40;
    fireEvent.scroll(topBar!);
    fireEvent.scroll(topBar!);
    expect(wrap!.scrollLeft).toBe(40);
  });
  it("rola sozinha perto das laterais, mais rápido junto à borda, e para no meio", () => {
    // Tabela de 100 a 900 px na tela.
    expect(edgeSpeed(500, 100, 900)).toBe(0);
    expect(edgeSpeed(105, 100, 900)).toBeLessThan(0);
    expect(edgeSpeed(895, 100, 900)).toBeGreaterThan(0);
    expect(Math.abs(edgeSpeed(101, 100, 900))).toBeGreaterThan(Math.abs(edgeSpeed(160, 100, 900)));
    expect(edgeSpeed(899, 100, 900)).toBeLessThanOrEqual(EDGE_MAX_SPEED);
    // Fora da tabela não rola.
    expect(edgeSpeed(50, 100, 900)).toBe(0);
    expect(edgeSpeed(950, 100, 900)).toBe(0);
  });

  it("a barra do topo fica logo abaixo do cabeçalho fixo, pela altura real dele", () => {
    const header = document.createElement("header");
    header.className = "topbar";
    header.style.position = "sticky";
    header.getBoundingClientRect = () => ({ height: 100 }) as DOMRect;
    document.body.appendChild(header);
    const { container } = render(
      <DualScroll className="table-wrap">
        <span>CT-e</span>
      </DualScroll>,
    );
    expect((container.firstElementChild as HTMLElement).style.top).toBe("100px");
    header.remove();
  });
});
