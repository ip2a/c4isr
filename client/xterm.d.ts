// The chunk bundler inlines css as text (scripts/build-client-chunks.mjs loader ".css": "text");
// xterm's stylesheet rides along inside the terminal chunk and is injected as a <style> tag.
declare module "*.css" { const css: string; export default css; }
