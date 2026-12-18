import { Bonjour } from "bonjour-service";

export interface MdnsAdvertiser {
  stop: () => void;
}

export function startMdnsAdvertiser(port: number): MdnsAdvertiser {
  try {
    const bonjour = new Bonjour();
    const service = bonjour.publish({
      name: "PhotoPortal",
      host: "photoportal.local",
      type: "http",
      port
    });

    return {
      stop: () => {
        try {
          service.stop?.();
        } catch {
          undefined;
        }
        try {
          bonjour.destroy();
        } catch {
          undefined;
        }
      }
    };
  } catch {
    return {
      stop: () => undefined
    };
  }
}
