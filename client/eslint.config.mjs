import tseslint from "typescript-eslint";
import vue from "eslint-plugin-vue";
import vueParser from "vue-eslint-parser";

const project = {
  project: "./tsconfig.json",
  extraFileExtensions: [".vue"],
  tsconfigRootDir: import.meta.dirname,
};
export default tseslint.config(
  { ignores: ["src/**/*.d.ts"] },
  ...vue.configs["flat/base"],
  {
    files: ["src/**/*.ts"],
    extends: [tseslint.configs.base],
    languageOptions: { parserOptions: project },
  },
  {
    files: ["src/**/*.vue"],
    plugins: { "@typescript-eslint": tseslint.plugin },
    languageOptions: {
      parser: vueParser,
      parserOptions: { ...project, parser: tseslint.parser },
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.vue"],
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "vue/no-v-html": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "AssignmentExpression[left.property.name=/^(inner|outer)HTML$/], CallExpression[callee.property.name='insertAdjacentHTML']",
          message: "Use html`…` with renderHtml() from shared/html.ts.",
        },
      ],
    },
  },
  {
    // Markup from the server, which escapes all text, and fixed application text.
    files: [
      "src/features/site/{PublicPagePreview,PublicProfilePage,SiteInformation}.vue",
    ],
    rules: { "vue/no-v-html": "off" },
  },
);
