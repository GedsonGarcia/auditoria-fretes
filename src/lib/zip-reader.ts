/**
 * Leitor mínimo de ZIP para extrair os XMLs de CT-e no navegador, sem dependências:
 * lê o diretório central e descompacta com DecompressionStream ("deflate-raw").
 * Aceita arquivos sem compressão (método 0) e Deflate (método 8); ZIP64 e criptografia não.
 */

export const ZIP_MAX_ENTRIES = 20000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;

export type ZipEntry = { name: string; data: Uint8Array };

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  }).pipeThrough(
    new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Entradas do ZIP cujo nome passa no filtro (por padrão, arquivos .xml). */
export async function readZip(
  buffer: ArrayBuffer,
  accept: (name: string) => boolean = (name) => /\.xml$/i.test(name),
): Promise<ZipEntry[]> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  // Fim do diretório central: assinatura 0x06054b50 nos últimos 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Arquivo ZIP inválido ou corrompido.");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || offset === 0xffffffff)
    throw new Error("ZIP muito grande (ZIP64). Divida em arquivos menores.");
  if (count > ZIP_MAX_ENTRIES)
    throw new Error(`O ZIP tem mais de ${ZIP_MAX_ENTRIES} arquivos. Divida em partes menores.`);

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("Arquivo ZIP corrompido.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/") || !accept(name.split("/").pop() ?? name)) continue;
    if (flags & 1) throw new Error(`O arquivo ${name} do ZIP está protegido por senha.`);
    if (size > MAX_ENTRY_BYTES) throw new Error(`O arquivo ${name} do ZIP é grande demais.`);
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error("Arquivo ZIP corrompido.");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + compressed);
    if (method === 0) entries.push({ name, data: raw });
    else if (method === 8) entries.push({ name, data: await inflateRaw(raw) });
    else throw new Error(`O arquivo ${name} usa uma compressão não suportada.`);
  }
  return entries;
}
