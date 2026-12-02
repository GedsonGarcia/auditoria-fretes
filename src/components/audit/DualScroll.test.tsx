import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DualScroll, syncScroll } from "./DualScroll";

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
});
