/**
 * 器件手册索引：把实验台左侧栏的「器件手册」抽屉要显示的数据集中在一处。
 *
 * 只有真的存在手册 PDF 的器件才列出来。讲义里的 74LS175/174 没有随包手册
 * （原 DS-VLAB 包里也没有这两份），所以它们继续走面板上的引脚读数，不伪造条目。
 */
import { DATASHEET_GROUPS, datasheetOrder } from "../../labs/freeform/pinProbe.js";

/** 器件类型 → 手册文件（public/datasheets 下的相对路径）。 */
export const DATASHEET_FILES = Object.freeze({
  "74LS181": "datasheets/74LS181.pdf",
  "74LS245": "datasheets/74LS245.pdf",
  "74LS273": "datasheets/74LS273.pdf",
  "74LS374": "datasheets/74LS374.pdf",
  "74LS163": "datasheets/74LS163.pdf",
  "74LS139": "datasheets/74LS139.pdf",
  RAM6116: "datasheets/RAM6116.pdf",
  EPROM2716C3: "datasheets/EPROM2716.pdf",
  EPROM2716C4: "datasheets/EPROM2716.pdf",
});

/** 实验台自身的操作手册（原 DS-VLAB help.pdf）。 */
export const LAB_HELP_FILE = "datasheets/_lab-help.pdf";

export const DATASHEET_NOTE = "手册为芯片厂商公开资料（原实验包随附），引脚编号与讲义一致。";

/** 只保留有手册的器件，断言的顺序与画布一致性由单元测试盯着。 */
export function datasheetCatalog(presentTypes = []) {
  return datasheetOrder(presentTypes)
    .map(group => ({
      ...group,
      items: group.items.filter(type => DATASHEET_FILES[type]).map(type => ({
        type,
        file: DATASHEET_FILES[type],
        onBoard: presentTypes.includes(type),
      })),
    }))
    .filter(group => group.items.length > 0);
}

/** 手册覆盖了哪些器件（用于回归：新增器件类型时提醒补手册）。 */
export function datasheetTypes() {
  return Object.values(DATASHEET_GROUPS).flat().filter(type => DATASHEET_FILES[type]);
}

export { DATASHEET_GROUPS };
