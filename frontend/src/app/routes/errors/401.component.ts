import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <h1>401 - Permission Denied</h1>
    <p>You do not have access to this page</p>
  `,
})
export class E401Component {}
