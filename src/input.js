/**
 * Handles Dynamic-Center Stationary-Base Virtual Joystick:
 * - On pointerdown anywhere in joystickZone, the joystick center anchors at that exact touch point.
 * - During pointermove, the joystick base stays stationary (does NOT move/follow the finger);
 *   only the inner knob moves within maxRadius.
 * - Also supports tactile Fire button and Keyboard fallback (WASD/Arrows + Space/J).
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
    this.disabled = false;

    this.keys = new Set();
    this._bindEvents();
  }

  setDisabled(val) {
    this.disabled = Boolean(val);
    if (this.disabled) {
      this.activePointerId = null;
      this.touchVec = { x: 0, y: 0 };
      this.joystickBase.classList.add('hidden');
      this.joystickHint.classList.remove('faded');
    }
  }

  _bindEvents() {
    this.joystickZone.addEventListener('pointerdown', (e) => {
      if (this.disabled || this.activePointerId !== null) return;
      e.preventDefault();
      this.onInteract?.();
      this.activePointerId = e.pointerId;
      this.joystickZone.setPointerCapture(e.pointerId);

      // Anchor joystick center at the exact touchdown point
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
      if (this.disabled || e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      const rect = this.joystickZone.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;

      // Base stays stationary at (originX, originY); clamp knob within maxRadius
      let dx = curX - this.originX;
      let dy = curY - this.originY;
      const dist = Math.hypot(dx, dy);

      if (dist > this.maxRadius) {
        const scale = this.maxRadius / dist;
        dx *= scale;
        dy *= scale;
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

    this.fireButton.addEventListener('pointerdown', (e) => {
      if (this.disabled) return;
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

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
      this.onInteract?.();

      if (code === 'KeyR' && !e.repeat) {
        this.onReset?.();
        return;
      }
      if (this.disabled) return;

      if ((code === 'Space' || code === 'KeyJ' || code === 'Enter') && !e.repeat) {
        this.fireButton.classList.add('pressed');
        this.onFire?.();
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
    if (this.disabled) return { x: 0, y: 0 };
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
