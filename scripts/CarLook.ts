import { MeshRenderer, quat, type GameObject } from 'messier';

// How a car model looks: its paint, its spoiler (the aero kit), and its wheels turning and steering. The models come
// from tools/models.mjs: every painted part uses the material named Paint, and each wheel is a pivot named
// "Wheel FL", "Wheel FR", "Wheel RL" or "Wheel RR".

/** Paints every part of `car` that uses the Paint material, and shows the spoiler from aero level 1. */
export function paintCar(car: GameObject, color: readonly number[], metallic: boolean, aero: number): void {
  car.traverse((o) => {
    const r = o.getComponent(MeshRenderer);
    if (r?.material?.name === 'Paint') {
      r.material.baseColor = [color[0], color[1], color[2], 1];
      r.material.metallic = metallic ? 0.75 : 0.05;
      r.material.roughness = metallic ? 0.22 : 0.42;
    }
  });
  car.find('Spoiler')?.setActive(aero > 0);
}

const WHEELS = ['Wheel FL', 'Wheel FR', 'Wheel RL', 'Wheel RR'];

/** Turns a car model's wheels: `spin` radians of rolling, `steer` radians of lock on the front pair. */
export class WheelRig {
  private readonly wheels: (GameObject | null)[];

  constructor(car: GameObject) {
    this.wheels = WHEELS.map((n) => car.find(n));
  }

  update(spin: number, steer: number): void {
    // Rolling forward (toward -Z) is a negative turn about +X.
    const roll = quat.fromAxisAngle([1, 0, 0], -spin);
    const turn = quat.multiply(quat.fromAxisAngle([0, 1, 0], -steer), roll);
    this.wheels.forEach((w, i) => {
      if (w) w.transform.rotation = i < 2 ? turn : roll;
    });
  }
}
