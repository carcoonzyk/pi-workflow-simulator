/**
 * ★ toolkit 自有守卫（四断言，DESIGN §3）。
 *
 * 本文件是 pi-ts-toolkit 的强制恢复集：retrofit 时若缺失或被篡改，
 * 将无条件恢复为模板版本（无需 force）。请勿手工改造本文件——
 * 它盯防的是"包还能不能被 pi 正确加载"这条底线：
 *   ① dist 入口可动态 import 且默认导出 register 函数；
 *   ② package.json 的 pi.extensions 指向真实存在的目录；
 *   ③ exports map "." 与 pi.extensions 目标解析到同一文件；
 *   ④ 注册工具 parameters 顶层必须满足 Object 规范（溯源 pi-browser#24 事故，防裸 anyOf/oneOf 引发模型 0-token 空响应假死）。
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const rootUrl = new URL("..", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", rootUrl), "utf8")) as {
	exports: Record<string, string>;
	pi: { extensions: string[] };
};

const extDir = pkg.pi.extensions[0]; // 例如 "./dist"
const extEntry = `${extDir}/index.js`;
const entryUrl = new URL(extEntry, rootUrl);

describe("toolkit-guard", () => {
	it("① dist 入口可动态 import 且默认导出 register 函数", async () => {
		const mod = await import(entryUrl.href);
		expect(typeof mod.default).toBe("function");
	});

	it("② pi.extensions 指向真实存在的目录", () => {
		expect(existsSync(fileURLToPath(new URL(extDir, rootUrl)))).toBe(true);
	});

	it("③ exports '.' 与 pi.extensions 目标一致", () => {
		const exportUrl = new URL(pkg.exports["."], rootUrl);
		expect(exportUrl.href).toBe(entryUrl.href);
	});

	it("④ 注册工具 parameters 顶层必须满足 Object 规范（防裸 anyOf/oneOf 引发模型静默空响应）", async () => {
		const mod = await import(entryUrl.href);
		const tools: Array<{ name: string; parameters?: Record<string, unknown> }> = [];
		const fakeApi = {
			registerTool(def: { name: string; parameters?: Record<string, unknown> }) {
				tools.push(def);
			},
			registerCommand() {},
			on() {},
			notify: async () => {},
		};
		if (typeof mod.default === "function") {
			try {
				mod.default(fakeApi);
			} catch {
				// 忽略非关键错误
			}
		}
		for (const tool of tools) {
			const schema = tool.parameters;
			expect(schema, `工具 ${tool.name} 缺少 parameters 架构`).toBeDefined();
			expect(schema?.type, `工具 ${tool.name} parameters 顶层必须为 object`).toBe("object");
			expect(schema?.anyOf, `工具 ${tool.name} parameters 顶层禁止裸 anyOf`).toBeUndefined();
			expect(schema?.oneOf, `工具 ${tool.name} parameters 顶层禁止裸 oneOf`).toBeUndefined();
			expect(
				typeof schema?.properties,
				`工具 ${tool.name} parameters.properties 必须为 object`
			).toBe("object");
		}
	});
});
