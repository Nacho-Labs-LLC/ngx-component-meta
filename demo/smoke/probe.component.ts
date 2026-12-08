import { Component, Input } from '@angular/core';

@Component({ selector: 'smoke-probe', standalone: true, template: '' })
export class SmokeProbe {
  /** Published consumer input. */
  @Input() title: string = 'hello';
}
