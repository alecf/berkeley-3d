// Swaps the picture when a stage is chosen
import s1 from './stage1.webp'
import s2 from './stage2.webp'
import s3 from './stage3.webp'
import s4 from './stage4.webp'
import s5 from './stage5.webp'
const urls = [s1, s2, s3, s4, s5], pic = document.querySelector<HTMLImageElement>('#pic')!, stages = [...document.querySelectorAll<HTMLButtonElement>('#stages button')]
for (const b of stages) {
  const url = urls[Number(b.dataset.n) - 1]; new Image().src = url // load early, so the swap is instant
  b.onclick = () => { pic.src = url; pic.alt = b.dataset.alt!; for (const x of stages) x.setAttribute('aria-pressed', String(x === b)) }
}
