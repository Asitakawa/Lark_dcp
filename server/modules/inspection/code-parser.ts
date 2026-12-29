export interface ProductCodePart {
  base: string;
  regions: string[];
  full: string;
}

/** & 同时连接编码本体、地区和多个商品；只有完整消费输入才算格式合法。 */
export const parseProductCodes = (value: string): ProductCodePart[] | null => {
  if (/\s/u.test(value)) return null;
  const tokens: string[] = value.split('&');
  const result: ProductCodePart[] = [];
  let index: number = 0;
  while (index < tokens.length) {
    if (!/^[A-Z]{3}$/u.test(tokens[index]) || !/^\d{5}$/u.test(tokens[index + 1] ?? '')) return null;
    if (tokens[index+1].endsWith('000')) return null;
    const base: string = `${tokens[index]}&${tokens[index + 1]}`;
    index += 2;
    const regions: string[] = [];
    while (index < tokens.length) {
      if (/^[A-Z]{3}$/u.test(tokens[index]) && /^\d{5}$/u.test(tokens[index + 1] ?? '')) break;
      if (!/^[A-Z]{2,12}$/u.test(tokens[index])) return null;
      regions.push(tokens[index]);
      index += 1;
    }
    result.push({ base, regions, full: [base, ...regions].join('&') });
  }
  return result.length > 0 ? result : null;
};
