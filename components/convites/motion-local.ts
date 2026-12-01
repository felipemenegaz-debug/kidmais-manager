import type { Conteudo } from '@/lib/convites/domain';
import { svgModelo } from '@/lib/convites/modelos';
import { particulasMotion } from './motion-frame';

/** Exportação experimental no navegador, sem provedor, GPU ou alteração de servidor. */
export async function baixarMotionLocal(conteudo: Conteudo, arte?: string) {
  if (!arte || !window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error('Este navegador não permite exportar a animação local.');
  if (document.hidden) throw new Error('Mantenha a aba do convite visível durante os 5 segundos da exportação.');
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  if (!mime) throw new Error('Exportação WebM não suportada neste navegador.');
  const resposta = await fetch(arte, { cache: 'no-store' });
  if (!resposta.ok) throw new Error('Não foi possível carregar a arte.');
  const bytes = await resposta.blob();
  const imagem = await new Promise<string>((resolve, reject) => {
    const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('Arte ilegível.')); r.readAsDataURL(bytes);
  });
  const svg = svgModelo(conteudo, { arte: imagem });
  const proporcao = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement.getAttribute('viewBox')?.split(/\s+/).map(Number);
  if (!proporcao || proporcao.length !== 4 || !proporcao[2] || !proporcao[3]) throw new Error('Proporção do convite inválida.');
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  let stream: MediaStream | undefined;
  let gravador: MediaRecorder | undefined;
  try {
    const img = new Image(); img.src = url; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = 768; canvas.height = Math.round(768 * proporcao[3] / proporcao[2]);
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas indisponível.');
    const desenhar = (segundos: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const p of particulasMotion(segundos, canvas.width, canvas.height)) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angulo); ctx.globalAlpha = .85;
        ctx.fillStyle = '#b88030'; ctx.beginPath(); ctx.moveTo(0, -p.raio); ctx.lineTo(p.raio * .5, 0); ctx.lineTo(0, p.raio); ctx.lineTo(-p.raio * .5, 0); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      ctx.globalAlpha = 1;
    };
    desenhar(0); stream = canvas.captureStream(24);
    const trilha = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
    gravador = recorder;
    const partes: Blob[] = [];
    const concluido = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = e => { if (e.data.size) partes.push(e.data); };
      recorder.onstop = () => resolve(new Blob(partes, { type: 'video/webm' }));
      recorder.onerror = () => reject(new Error('Falha ao gravar a animação.'));
    });
    void concluido.catch(() => {});
    gravador.start();
    await new Promise<void>((resolve, reject) => {
      const inicio = performance.now(); let quadros = 0;
      const timer = setInterval(() => {
        if (document.hidden) { clearInterval(timer); reject(new Error('Exportação interrompida: mantenha esta aba visível e tente novamente.')); return; }
        const tempo = Math.min((performance.now() - inicio) / 1000, 5);
        desenhar(tempo); trilha.requestFrame?.(); quadros++;
        if (tempo >= 5) { clearInterval(timer); if (quadros < 30) reject(new Error('Poucos quadros capturados. Mantenha a aba visível e tente novamente.')); else resolve(); }
      }, 1000 / 24);
    });
    gravador.stop(); const blob = await concluido;
    if (!blob.size) throw new Error('Animação vazia.');
    const download = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = download; a.download = 'convite-animado.webm'; a.click(); setTimeout(() => URL.revokeObjectURL(download), 10_000);
  } finally { if (gravador && gravador.state !== 'inactive') gravador.stop(); stream?.getTracks().forEach(t => t.stop()); URL.revokeObjectURL(url); }
}
