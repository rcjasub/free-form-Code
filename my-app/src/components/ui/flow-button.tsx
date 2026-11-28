import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

// A pill button whose label slides over as a circle fills it on hover, one
// arrow leaving on the right as another comes in on the left. Colored for
// a dark background: white outline and text, filling white with dark text.

type FlowButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  text?: string;
};

export function FlowButton({ text = "Modern Button", className, type = "button", ...props }: FlowButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "group relative flex items-center justify-center gap-1 overflow-hidden rounded-[100px] border-[1.5px] border-white/30 bg-transparent px-8 py-3 text-sm font-semibold text-white cursor-pointer transition-all duration-[600ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-transparent hover:text-[#111111] hover:rounded-[12px] active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-60",
        className,
      )}
      {...props}
    >
      {/* the arrow that comes in on the left */}
      <ArrowRight
        aria-hidden
        className="absolute w-4 h-4 left-[-25%] stroke-white fill-none z-[9] group-hover:left-4 group-hover:stroke-[#111111] transition-all duration-[800ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      />

      <span className="relative z-[1] -translate-x-3 group-hover:translate-x-3 transition-all duration-[800ms] ease-out">
        {text}
      </span>

      {/* the circle that fills the button */}
      <span
        aria-hidden
        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-[50%] opacity-0 group-hover:w-[600px] group-hover:h-[600px] group-hover:opacity-100 transition-all duration-[800ms] ease-[cubic-bezier(0.19,1,0.22,1)]"
      />

      {/* the arrow that leaves on the right */}
      <ArrowRight
        aria-hidden
        className="absolute w-4 h-4 right-4 stroke-white fill-none z-[9] group-hover:right-[-25%] group-hover:stroke-[#111111] transition-all duration-[800ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      />
    </button>
  );
}
