import type { ComponentPropsWithoutRef } from "react";

type ImageProps = ComponentPropsWithoutRef<"img"> & {
  priority?: boolean;
  unoptimized?: boolean;
};

export default function Image({ priority, alt, ...props }: ImageProps) {
  // The desktop build bundles images and has no Next image server.
  delete props.unoptimized;
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt={alt ?? ""} fetchPriority={priority ? "high" : "auto"} />;
}
