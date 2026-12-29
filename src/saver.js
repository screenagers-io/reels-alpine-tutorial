/** Packs a finished film frame as a PNG and hands it to tools/capture.mjs, while the page draws the next one. */
onmessage = async ({ data: { id, picture, to } }) => {
  try {
    const canvas = new OffscreenCanvas(picture.width, picture.height)
    canvas.getContext('2d').drawImage(picture, 0, 0)
    picture.close()
    const answer = await fetch(to, { method: 'POST', body: await canvas.convertToBlob({ type: 'image/png' }) })
    if (!answer.ok) throw new Error(`saving ${to} failed: ${answer.status}`)
    postMessage({ id })
  } catch (e) { postMessage({ id, wrong: String(e) }) }
}
