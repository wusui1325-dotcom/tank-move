/**
 * Handles Dynamic Floating Virtual Joystick (touch/pointer),
 * tactile Fire button, and Keyboard fallback (WASD/Arrows + Space/J).
 */
export class InputController {
  constructor({ joystickZone, joystickBase, joystickKnob, joystickHint, fireButton, onFire, onReset, onInteract }) {
    this.joystickZone = joystickZone;
    this.joystickBase = joystickBase;
    this.joystickKnob = joystickKnob;
    this.joystickHint = joystickHint;
    this.fireButton = fireButton;
    this.onFire = onFire;
    this.onReset = onReset;
    this.onInteract = onInteract;

    this.maxRadius = 42;
    this.activePointerId = null;
    this.originX = 0;
    this.originY = 0;
    this.touchVec = { x: 0, y: 0 };

    this.keys = new Set();
    this._bindEvents();
  }

  _bindEvents() {
    // Floating virtual joystick: anchors wherever the user touches inside joystickZone
    this.joystickZone.addEventListener('pointerdown', (e) => {
      if (this.activePointerId !== null) return;
      e.preventDefault();
      this.onInteract?.();
      this.activePointerId = e.pointerId;
      this.joystickZone.setPointerCapture(e.pointerId);

      const rect = this.joystickZone.getBoundingClientRect();
      this.originX = e.clientX - rect.left;
      this.originY = e.clientY - rect.top;

      this.joystickBase.style.left = `${this.originX}px`;
      this.joystickBase.style.top = `${this.originY}px`;
      this.joystickBase.classList.remove('hidden');
      this.joystickHint.classList.add('faded');
      this.joystickKnob.style.transform = 'translate3d(0px, 0px, 0px)';
      this.touchVec = { x: 0, y: 0 };
    });

    this.joystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      const rect = this.joystickZone.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;

      let dx = curX - this.originX;
      let dy = curY - this.originY;
      const dist = Math.hypot(dx, dy);

      if (dist > this.maxRadius) {
        // Floating follow: gently drag origin if user pushes far past radius
        const excess = dist - this.maxRadius;
        const ux = dx / dist;
        const uy = dy / dist;
        this.originX = Math.max(24, Math.min(rect.width - 24, this.originX + ux * excess * 0.45));
        this.originY = Math.max(24, Math.min(rect.height - 24, this.originY + uy * excess * 0.45));
        this.joystickBase.style.left = `${this.originX}px`;
        this.joystickBase.style.top = `${this.originY}px`;
        dx = ux * this.maxRadius;
        dy = uy * this.maxRadius;
      }

      this.joystickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      this.touchVec = {
        x: dx / this.maxRadius,
        y: dy / this.maxRadius,
      };
    });

    const endJoystick = (e) => {
      if (e.pointerId !== this.activePointerId) return;
      this.activePointerId = null;
      this.touchVec = { x: 0, y: 0 };
      this.joystickBase.classList.add('hidden');
      this.joystickHint.classList.remove('faded');
      this.joystickKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    };

    this.joystickZone.addEventListener('pointerup', endJoystick);
    this.joystickZone.addEventListener('pointercancel', endJoystick);

    // Fire button: fires immediately on pointerdown (zero fire-interval limit)
    this.fireButton.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onInteract?.();
      this.fireButton.classList.add('pressed');
      this.onFire?.();
    });

    const releaseFire = () => {
      this.fireButton.classList.remove('pressed');
    };
    this.fireButton.addEventListener('pointerup', releaseFire);
    this.fireButton.addEventListener('pointercancel', releaseFire);
    this.fireButton.addEventListener('pointerleave', releaseFire);

    // Keyboard fallback for desktop / tablet keyboard users
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
      this.onInteract?.();

      if ((code === 'Space' || code === 'KeyJ' || code === 'Enter') && !e.repeat) {
        this.fireButton.classList.add('pressed');
        this.onFire?.();
        return;
      }
      if (code === 'KeyR' && !e.repeat) {
        this.onReset?.();
        return;
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      const code = e.code;
      if (code === 'Space' || code === 'KeyJ' || code === 'Enter') {
        this.fireButton.classList.remove('pressed');
      }
      this.keys.delete(code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.activePointerId = null;
      this.touchVec = { x: 0, y: 0 };
      this.joystickBase.classList.add('hidden');
      this.joystickHint.classList.remove('faded');
    });
  }

  getMoveVector() {
    if (this.activePointerId !== null) {
      return this.touchVec;
    }

    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;

    const len = Math.hypot(kx, ky);
    if (len > 0) {
      return { x: kx / len, y: ky / len };
    }
    return { x: 0, y: 0 };
  }
}
