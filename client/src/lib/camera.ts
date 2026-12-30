/** Show the back camera in ``video``. ``stop`` lets the camera go, also when it is still starting. */
export function startCamera(video: () => HTMLVideoElement | null, width: number, height: number) {
  let stopped = false;
  let release = () => {};
  const stop = () => {
    stopped = true;
    release();
  };
  const ready = (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: width }, height: { ideal: height } },
    });
    release = () => stream.getTracks().forEach((track) => track.stop());
    const el = video();
    if (stopped || !el) {
      release();
      return;
    }
    el.srcObject = stream;
    await el.play();
  })();
  return { ready, stop };
}
