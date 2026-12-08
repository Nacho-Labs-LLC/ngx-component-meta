declare module '@angular/core' {
  export function Component(options: {
    selector: string;
    template: string;
    standalone?: boolean;
  }): ClassDecorator;
  export function Input(): PropertyDecorator;
}
