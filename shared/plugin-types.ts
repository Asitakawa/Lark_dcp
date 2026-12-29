// ---- plugin:scan_src_archive_26 ----
// ============================================================
// 插件 scan_src_archive_26 (点检源-26新系统建档申请表) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type ScanSrcArchiveTwoSixInput = {
  fieldNames?: string[];
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conditions?: {
      fieldName: string;
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
    }[];
    conjunction?: "and" | "or";
  };
  textFormat?: "plain" | "original";
  pageToken?: string;
  pageSize?: number;
};

/**
 * const input: ScanSrcArchiveTwoSixInput = { fieldNames, sort, filter, ... };
 * capabilityClient.load('scan_src_archive_26').call<ScanSrcArchiveTwoSixOutput>('searchRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { hasMore, pageToken, total, ... } = result;
 * 返回值形如：
 *   {"hasMore":false,"pageToken":"示例文本","total":0,"records":[{"id":"示例文本","record":{"零售价/元":null,"品牌（存档）":null,"属性（售卖品/物料/样品/赠品）":"示例文本","自动化填写项目编号":null,"IP名称":"示例文本","品牌":"示例文本","装箱规格":null,"零售价":null,"规格（x个/盒  x盒/箱  X个/箱 ）如：6个/盒 12盒/箱 72个/箱":null,"需提供产品图":[],"备注":null,"条码（生成后填写）":{},"一级分类":"示例文本","二级分类":"示例文本","项目编号":null,"单位":null,"建档人":[],"必填校验":{},"内部产品编码":null,"类别":"示例文本","税收分类简称":"示例文本","建档状态":"示例文本","申请时间":0,"需求申请方":[],"产品建档名称":null,"归属月份":null}}]}
 */
export type ScanSrcArchiveTwoSixOutput = {
  hasMore: boolean;
  pageToken?: string;
  total?: number;
  records: {
    id: string;
    record: {
      '零售价/元'?: unknown;
      '品牌（存档）'?: unknown;
      '属性（售卖品/物料/样品/赠品）'?: string;
      '自动化填写项目编号'?: unknown;
      'IP名称'?: string;
      '品牌'?: string;
      '装箱规格'?: unknown;
      '零售价'?: unknown;
      '规格（x个/盒  x盒/箱  X个/箱 ）如：6个/盒 12盒/箱 72个/箱'?: unknown;
      '需提供产品图'?: {
        size: number;
        tmpUrl: string;
        type: string;
        name: string;
      }[];
      '备注'?: unknown;
      '条码（生成后填写）'?: {
        text: string;
        originalValue?: {
          link?: string;
          mentionType?: unknown;
          token?: string;
          type: string;
          text: string;
        }[];
      };
      '一级分类'?: string;
      '二级分类'?: string;
      '项目编号'?: unknown;
      '单位'?: unknown;
      '建档人'?: number[];
      '必填校验'?: {
        bizType: "Text" | "Email" | "Barcode" | "Number" | "Progress" | "Currency" | "Rating" | "SingleSelect" | "MultiSelect" | "DateTime" | "Checkbox" | "User" | "Phone" | "Url" | "Attachment" | "Location" | "GroupChat" | "Stage" | "Object" | "SingleLink" | "Lookup" | "DuplexLink" | "CreatedTime" | "ModifiedTime" | "CreatedUser" | "ModifiedUser" | "AutoNumber" | "Formula" | "Button";
        value?: unknown;
      };
      '内部产品编码'?: unknown;
      '类别'?: string;
      '税收分类简称'?: string;
      '建档状态'?: string;
      '申请时间'?: number;
      '需求申请方'?: number[];
      '产品建档名称'?: unknown;
      '归属月份'?: unknown;
    };
  }[];
};
// ---- end:scan_src_archive_26 ----



// ---- plugin:dict_ip_registry ----
// ============================================================
// 插件 dict_ip_registry (字典-IP编码表) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type DictIpRegistryInput = {
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conditions?: {
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
      fieldName: string;
    }[];
    conjunction?: "and" | "or";
  };
  textFormat?: "plain" | "original";
  pageToken?: string;
  pageSize?: number;
  fieldNames?: string[];
};

/**
 * const input: DictIpRegistryInput = { sort, filter, textFormat, ... };
 * capabilityClient.load('dict_ip_registry').call<DictIpRegistryOutput>('searchRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { total, records, hasMore, ... } = result;
 * 返回值形如：
 *   {"total":0,"records":[{"record":{"中文描述":null,"授权地区":[],"备注":null,"查重":{},"IP级别（公司内部评估）":"示例文本","IP来源类型":"示例文本","IP代码（内部用）":{},"IP三位缩写（内部用）":null,"英文描述":null,"系统字段建议":"示例文本","备注--1/4":null,"备注-给雯弋--12.25":null},"id":"示例文本"}],"hasMore":false,"pageToken":"示例文本"}
 */
export type DictIpRegistryOutput = {
  total?: number;
  records: {
    record: {
      '中文描述'?: unknown;
      '授权地区'?: string[];
      '备注'?: unknown;
      '查重'?: {
        bizType: "Text" | "Email" | "Barcode" | "Number" | "Progress" | "Currency" | "Rating" | "SingleSelect" | "MultiSelect" | "DateTime" | "Checkbox" | "User" | "Phone" | "Url" | "Attachment" | "Location" | "GroupChat" | "Stage" | "Object" | "SingleLink" | "Lookup" | "DuplexLink" | "CreatedTime" | "ModifiedTime" | "CreatedUser" | "ModifiedUser" | "AutoNumber" | "Formula" | "Button";
        value?: unknown;
      };
      'IP级别（公司内部评估）'?: string;
      'IP来源类型'?: string;
      'IP代码（内部用）'?: {
        text: string;
        originalValue?: {
          type: string;
          text: string;
          link?: string;
          mentionType?: unknown;
          token?: string;
        }[];
      };
      'IP三位缩写（内部用）'?: unknown;
      '英文描述'?: unknown;
      '系统字段建议'?: string;
      '备注--1/4'?: unknown;
      '备注-给雯弋--12.25'?: unknown;
    };
    id: string;
  }[];
  hasMore: boolean;
  pageToken?: string;
};
// ---- end:dict_ip_registry ----

// ---- plugin:dict_region_code ----
// ============================================================
// 插件 dict_region_code (字典-地区编码表) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type DictRegionCodeAddrecordcommentInput = {
  recordID: string;
  commentID?: string;
  content: unknown[];
};

/**
 * const input: DictRegionCodeAddrecordcommentInput = { recordID, commentID, content };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeAddrecordcommentOutput>('addRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { replyID, commentID } = result;
 * 返回值形如：
 *   {"replyID":"示例文本","commentID":"示例文本"}
 */
export type DictRegionCodeAddrecordcommentOutput = {
  replyID: string;
  commentID: string;
};

export type DictRegionCodeAggregatequeryInput = {
  dimensions?: ("地区缩写（内部用）" | "中文描述" | "英文描述" | "地理位置" | "备注")[];
  measures?: {
    fieldName: string;
    aggregation: "sum" | "count" | "count_all" | "avg" | "min" | "max" | "distinct_count";
    alias?: string;
  }[];
  pageToken?: string;
  pageSize?: number;
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conjunction?: "and" | "or";
    conditions?: {
      fieldName: string;
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
    }[];
  };
  expandArrayDimension?: boolean;
};

/**
 * const input: DictRegionCodeAggregatequeryInput = { dimensions, measures, pageToken, ... };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeAggregatequeryOutput>('aggregateQuery', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { result, hasMore, pageToken } = result;
 * 返回值形如：
 *   {"result":[{}],"hasMore":false,"pageToken":"示例文本"}
 */
export type DictRegionCodeAggregatequeryOutput = {
  result: {

  }[];
  hasMore: boolean;
  pageToken?: string;
};

export type DictRegionCodeBatchaddrecordsInput = {
  clientToken?: string;
  records: {
    record: {
      '地区缩写（内部用）'?: unknown;
      '中文描述'?: unknown;
      '英文描述'?: unknown;
      '地理位置'?: string[];
      '备注'?: unknown;
    };
  }[];
};

/**
 * const input: DictRegionCodeBatchaddrecordsInput = { clientToken, records };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeBatchaddrecordsOutput>('batchAddRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { records } = result;
 * 返回值形如：
 *   {"records":[{"id":"示例文本"}]}
 */
export type DictRegionCodeBatchaddrecordsOutput = {
  records: {
    id: string;
  }[];
};

export type DictRegionCodeBatchupdaterecordsInput = {
  records: {
    id: string;
    record: {
      '地区缩写（内部用）'?: unknown;
      '中文描述'?: unknown;
      '英文描述'?: unknown;
      '地理位置'?: string[];
      '备注'?: unknown;
    };
  }[];
};

/**
 * const input: DictRegionCodeBatchupdaterecordsInput = { records };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeBatchupdaterecordsOutput>('batchUpdateRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { records } = result;
 * 返回值形如：
 *   {"records":[{"id":"示例文本"}]}
 */
export type DictRegionCodeBatchupdaterecordsOutput = {
  records: {
    id: string;
  }[];
};

export type DictRegionCodeDeleterecordcommentInput = {
  recordID: string;
  commentID: string;
  replyID?: string;
};

/**
 * const input: DictRegionCodeDeleterecordcommentInput = { recordID, commentID, replyID };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeDeleterecordcommentOutput>('deleteRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { commentID, commentDeleted } = result;
 * 返回值形如：
 *   {"commentID":"示例文本","commentDeleted":false}
 */
export type DictRegionCodeDeleterecordcommentOutput = {
  commentID: string;
  commentDeleted: boolean;
};

export type DictRegionCodeDeleterecordsInput = {
  recordIDs: string[];
};

/**
 * const input: DictRegionCodeDeleterecordsInput = { recordIDs };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeDeleterecordsOutput>('deleteRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { success } = result;
 * 返回值形如：
 *   {"success":false}
 */
export type DictRegionCodeDeleterecordsOutput = {
  success: boolean;
};

export type DictRegionCodeGetrecordInput = {
  recordID: string;
  textFormat?: "plain" | "original";
};

/**
 * const input: DictRegionCodeGetrecordInput = { recordID, textFormat };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeGetrecordOutput>('getRecord', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { record, id } = result;
 * 返回值形如：
 *   {"record":{"地理位置":["示例文本"],"备注":null,"地区代码":"示例文本","地区缩写（内部用）":{"text":"示例文本","originalValue":[{}]},"中文描述":null,"英文描述":null},"id":"示例文本"}
 */
export type DictRegionCodeGetrecordOutput = {
  record?: {
    '地理位置'?: string[];
    '备注'?: unknown;
    '地区代码'?: string;
    '地区缩写（内部用）'?: {
      text: string;
      originalValue?: {
        text: string;
        link?: string;
        mentionType?: unknown;
        token?: string;
        type: string;
      }[];
    };
    '中文描述'?: unknown;
    '英文描述'?: unknown;
  };
  id: string;
};

export type DictRegionCodeListrecordcommentsInput = {
  recordID: string;
  commentID?: string;
  pageSize?: number;
  pageToken?: string;
};

/**
 * const input: DictRegionCodeListrecordcommentsInput = { recordID, commentID, pageSize, ... };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeListrecordcommentsOutput>('listRecordComments', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { comments, hasMore, pageToken } = result;
 * 返回值形如：
 *   {"comments":[{"createTime":0,"isSolved":false,"replies":[{}],"commentID":"示例文本","creator":0}],"hasMore":false,"pageToken":"示例文本"}
 */
export type DictRegionCodeListrecordcommentsOutput = {
  comments: {
    createTime: number;
    isSolved: boolean;
    replies: {
      replyID: string;
      creator?: unknown;
      createTime: unknown;
      content: unknown[];
    }[];
    commentID: string;
    creator?: number;
  }[];
  hasMore: boolean;
  pageToken: string;
};

export type DictRegionCodeSearchrecordsInput = {
  pageToken?: string;
  pageSize?: number;
  fieldNames?: string[];
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conjunction?: "and" | "or";
    conditions?: {
      fieldName: string;
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
    }[];
  };
  textFormat?: "plain" | "original";
};

/**
 * const input: DictRegionCodeSearchrecordsInput = { pageToken, pageSize, fieldNames, ... };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeSearchrecordsOutput>('searchRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { records, hasMore, pageToken, ... } = result;
 * 返回值形如：
 *   {"records":[{"id":"示例文本","record":{"英文描述":null,"地理位置":[],"备注":null,"地区代码":"示例文本","地区缩写（内部用）":{},"中文描述":null}}],"hasMore":false,"pageToken":"示例文本","total":0}
 */
export type DictRegionCodeSearchrecordsOutput = {
  records: {
    id: string;
    record: {
      '英文描述'?: unknown;
      '地理位置'?: string[];
      '备注'?: unknown;
      '地区代码'?: string;
      '地区缩写（内部用）'?: {
        text: string;
        originalValue?: {
          link?: string;
          mentionType?: unknown;
          token?: string;
          type: string;
          text: string;
        }[];
      };
      '中文描述'?: unknown;
    };
  }[];
  hasMore: boolean;
  pageToken?: string;
  total?: number;
};

export type DictRegionCodeUpdaterecordcommentInput = {
  replyID: string;
  content: unknown[];
  recordID: string;
  commentID: string;
};

/**
 * const input: DictRegionCodeUpdaterecordcommentInput = { replyID, content, recordID, ... };
 * capabilityClient.load('dict_region_code').call<DictRegionCodeUpdaterecordcommentOutput>('updateRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { commentID, replyID } = result;
 * 返回值形如：
 *   {"commentID":"示例文本","replyID":"示例文本"}
 */
export type DictRegionCodeUpdaterecordcommentOutput = {
  commentID: string;
  replyID: string;
};
// ---- end:dict_region_code ----

// ---- plugin:inspection_notification_bot_1 ----
// ============================================================
// 插件 inspection_notification_bot_1 (点检通知机器人) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type InspectionNotificationBotOneInput = {
  /** 飞书消息标题 */
  title: string;
  /** 飞书消息正文，支持 markdown */
  content: string;
  /** 妙搭 userId 列表，接收人 */
  receiverIds: string[];
};

/**
 * const input: InspectionNotificationBotOneInput = { title, content, receiverIds };
 * capabilityClient.load('inspection_notification_bot_1').call<InspectionNotificationBotOneOutput>('send_feishu_message', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { success } = result;
 * 返回值形如：
 *   {"success":false}
 */
export type InspectionNotificationBotOneOutput = {
  success: boolean;
};
// ---- end:inspection_notification_bot_1 ----

// ---- plugin:dict_product_code ----
// ============================================================
// 插件 dict_product_code (字典-中台赋码记录) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type DictProductCodeAddrecordcommentInput = {
  recordID: string;
  commentID?: string;
  content: unknown[];
};

/**
 * const input: DictProductCodeAddrecordcommentInput = { recordID, commentID, content };
 * capabilityClient.load('dict_product_code').call<DictProductCodeAddrecordcommentOutput>('addRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { commentID, replyID } = result;
 * 返回值形如：
 *   {"commentID":"示例文本","replyID":"示例文本"}
 */
export type DictProductCodeAddrecordcommentOutput = {
  commentID: string;
  replyID: string;
};

export type DictProductCodeAggregatequeryInput = {
  dimensions?: ("内部产品编码" | "内部产品编码（汇总前）" | "项目编码" | "商品名称" | "英文名" | "IP名称" | "" | "所属版权" | "IP授权商" | "产品大类" | "产品系列" | "零售价" | "产品状态" | "状态更新时间" | "上市地区" | "sku数/个" | "产地" | "项目负责人" | "首批计划入仓时间（实际）" | "上市季度" | "首单数量（个）" | "首单样品数量（套）" | "型号" | "执行标准" | "商品代码" | "产品材质" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "" | "产品尺寸(MM)" | "产品净重(G)" | "小盒包裝尺寸(MM)" | "小盒裝盒净重(G)" | "小盒裝盒毛重(G)" | "中盒包裝尺寸(MM)" | "中盒裝盒净重(G)" | "中盒裝盒毛重(G)" | "整箱尺寸-长(CM)" | "整箱尺寸-宽(CM)" | "整箱尺寸-高(CM)" | "整箱装箱毛重(KG)" | "整箱装箱净重(KG)" | "装箱规格" | "品牌编码" | "品牌审核通过产品序列号" | "包装大货品牌审核通过时间" | "信息来源（新建的项目无需填写）" | "" | "" | "企划专员" | "" | "" | "" | "" | "")[];
  measures?: {
    fieldName: string;
    aggregation: "sum" | "count" | "count_all" | "avg" | "min" | "max" | "distinct_count";
    alias?: string;
  }[];
  pageToken?: string;
  pageSize?: number;
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conditions?: {
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
      fieldName: string;
    }[];
    conjunction?: "and" | "or";
  };
  expandArrayDimension?: boolean;
};

/**
 * const input: DictProductCodeAggregatequeryInput = { dimensions, measures, pageToken, ... };
 * capabilityClient.load('dict_product_code').call<DictProductCodeAggregatequeryOutput>('aggregateQuery', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { result, hasMore, pageToken } = result;
 * 返回值形如：
 *   {"result":[{}],"hasMore":false,"pageToken":"示例文本"}
 */
export type DictProductCodeAggregatequeryOutput = {
  result: {

  }[];
  hasMore: boolean;
  pageToken?: string;
};

export type DictProductCodeBatchaddrecordsInput = {
  clientToken?: string;
  records: {
    record: {
      '首单样品数量（套）'?: number;
      '中盒裝盒净重(G)'?: unknown;
      '整箱尺寸-宽(CM)'?: unknown;
      '产品尺寸(MM)'?: unknown;
      '内部产品编码'?: unknown;
      '产品状态'?: string;
      '执行标准'?: unknown;
      '装箱规格'?: unknown;
      '包装大货品牌审核通过时间'?: unknown;
      '内部产品编码（汇总前）'?: unknown;
      '整箱尺寸-高(CM)'?: unknown;
      '整箱装箱净重(KG)'?: unknown;
      '品牌编码'?: unknown;
      '首单数量（个）'?: number;
      '产品净重(G)'?: unknown;
      '中盒包裝尺寸(MM)'?: unknown;
      'IP名称'?: string;
      '产品大类'?: string;
      '零售价'?: number;
      '上市地区'?: string[];
      'sku数/个'?: unknown;
      '商品代码'?: unknown;
      '产品材质'?: string[];
      '项目编码'?: unknown;
      'IP授权商'?: unknown;
      '产品系列'?: string;
      '项目负责人'?: number[];
      '首批计划入仓时间（实际）'?: unknown;
      '小盒裝盒净重(G)'?: unknown;
      '商品名称'?: unknown;
      ''?: number[];
      '所属版权'?: string;
      '整箱装箱毛重(KG)'?: unknown;
      '品牌审核通过产品序列号'?: unknown;
      '信息来源（新建的项目无需填写）'?: string;
      '上市季度'?: string;
      '小盒包裝尺寸(MM)'?: unknown;
      '中盒裝盒毛重(G)'?: unknown;
      '小盒裝盒毛重(G)'?: unknown;
      '整箱尺寸-长(CM)'?: unknown;
      '企划专员'?: number[];
      '英文名'?: unknown;
      '产地'?: string;
      '型号'?: unknown;
    };
  }[];
};

/**
 * const input: DictProductCodeBatchaddrecordsInput = { clientToken, records };
 * capabilityClient.load('dict_product_code').call<DictProductCodeBatchaddrecordsOutput>('batchAddRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { records } = result;
 * 返回值形如：
 *   {"records":[{"id":"示例文本"}]}
 */
export type DictProductCodeBatchaddrecordsOutput = {
  records: {
    id: string;
  }[];
};

export type DictProductCodeBatchupdaterecordsInput = {
  records: {
    id: string;
    record: {
      '品牌审核通过产品序列号'?: unknown;
      '信息来源（新建的项目无需填写）'?: string;
      '产品系列'?: string;
      '零售价'?: number;
      '品牌编码'?: unknown;
      '整箱尺寸-高(CM)'?: unknown;
      '装箱规格'?: unknown;
      '企划专员'?: number[];
      'IP授权商'?: unknown;
      '首批计划入仓时间（实际）'?: unknown;
      '小盒包裝尺寸(MM)'?: unknown;
      '中盒裝盒净重(G)'?: unknown;
      '中盒裝盒毛重(G)'?: unknown;
      '整箱尺寸-长(CM)'?: unknown;
      '执行标准'?: unknown;
      '商品代码'?: unknown;
      '内部产品编码'?: unknown;
      '包装大货品牌审核通过时间'?: unknown;
      'IP名称'?: string;
      '整箱尺寸-宽(CM)'?: unknown;
      '整箱装箱净重(KG)'?: unknown;
      '产地'?: string;
      '产品尺寸(MM)'?: unknown;
      '整箱装箱毛重(KG)'?: unknown;
      '首单数量（个）'?: number;
      ''?: number[];
      '产品大类'?: string;
      '产品状态'?: string;
      '商品名称'?: unknown;
      '英文名'?: unknown;
      '上市地区'?: string[];
      'sku数/个'?: unknown;
      '项目负责人'?: number[];
      '型号'?: unknown;
      '产品材质'?: string[];
      '内部产品编码（汇总前）'?: unknown;
      '产品净重(G)'?: unknown;
      '上市季度'?: string;
      '小盒裝盒净重(G)'?: unknown;
      '小盒裝盒毛重(G)'?: unknown;
      '中盒包裝尺寸(MM)'?: unknown;
      '项目编码'?: unknown;
      '所属版权'?: string;
      '首单样品数量（套）'?: number;
    };
  }[];
};

/**
 * const input: DictProductCodeBatchupdaterecordsInput = { records };
 * capabilityClient.load('dict_product_code').call<DictProductCodeBatchupdaterecordsOutput>('batchUpdateRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { records } = result;
 * 返回值形如：
 *   {"records":[{"id":"示例文本"}]}
 */
export type DictProductCodeBatchupdaterecordsOutput = {
  records: {
    id: string;
  }[];
};

export type DictProductCodeDeleterecordcommentInput = {
  recordID: string;
  commentID: string;
  replyID?: string;
};

/**
 * const input: DictProductCodeDeleterecordcommentInput = { recordID, commentID, replyID };
 * capabilityClient.load('dict_product_code').call<DictProductCodeDeleterecordcommentOutput>('deleteRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { commentDeleted, commentID } = result;
 * 返回值形如：
 *   {"commentDeleted":false,"commentID":"示例文本"}
 */
export type DictProductCodeDeleterecordcommentOutput = {
  commentDeleted: boolean;
  commentID: string;
};

export type DictProductCodeDeleterecordsInput = {
  recordIDs: string[];
};

/**
 * const input: DictProductCodeDeleterecordsInput = { recordIDs };
 * capabilityClient.load('dict_product_code').call<DictProductCodeDeleterecordsOutput>('deleteRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { success } = result;
 * 返回值形如：
 *   {"success":false}
 */
export type DictProductCodeDeleterecordsOutput = {
  success: boolean;
};

export type DictProductCodeGetrecordInput = {
  recordID: string;
  textFormat?: "plain" | "original";
};

/**
 * const input: DictProductCodeGetrecordInput = { recordID, textFormat };
 * capabilityClient.load('dict_product_code').call<DictProductCodeGetrecordOutput>('getRecord', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { id, record } = result;
 * 返回值形如：
 *   {"id":"示例文本","record":{"产品图片":[{"name":"示例文本","size":0,"tmpUrl":"示例文本","type":"示例文本"}],"型号":null,"内部产品编码（汇总前）":null,"IP授权商":null,"产品系列":"示例文本","产地":"示例文本","首单样品数量（套）":0,"商品代码":null,"产品材质":["示例文本"],"小盒包裝尺寸(MM)":null,"整箱尺寸-宽(CM)":null,"整箱装箱净重(KG)":null,"项目编码":null,"产品编码查重":{"bizType":"Text","value":null},"所属版权":"示例文本","产品净重(G)":null,"整箱装箱毛重(KG)":null,"装箱规格":null,"信息来源（新建的项目无需填写）":"示例文本","状态更新时间":0,"小盒裝盒毛重(G)":null,"中盒裝盒净重(G)":null,"整箱尺寸-高(CM)":null,"零售价":0,"上市地区":["示例文本"],"上市月份":null,"中盒包裝尺寸(MM)":null,"英文名":null,"IP名称":"示例文本","":null,"产品大类":"示例文本","整箱尺寸-长(CM)":null,"品牌审核通过产品序列号":null,"包装大货品牌审核通过时间":null,"商品名称":null,"首批计划入仓时间（实际）":null,"上市季度":"示例文本","首单数量（个）":0,"品牌编码":null,"内部产品编码":{"text":"示例文本","originalValue":[{}]},"产品尺寸(MM)":null,"小盒裝盒净重(G)":null,"中盒裝盒毛重(G)":null,"企划专员":[0],"产品状态":"示例文本","sku数/个":null,"项目负责人":[0],"执行标准":null}}
 */
export type DictProductCodeGetrecordOutput = {
  id: string;
  record?: {
    '产品图片'?: {
      name: string;
      size: number;
      tmpUrl: string;
      type: string;
    }[];
    '型号'?: unknown;
    '内部产品编码（汇总前）'?: unknown;
    'IP授权商'?: unknown;
    '产品系列'?: string;
    '产地'?: string;
    '首单样品数量（套）'?: number;
    '商品代码'?: unknown;
    '产品材质'?: string[];
    '小盒包裝尺寸(MM)'?: unknown;
    '整箱尺寸-宽(CM)'?: unknown;
    '整箱装箱净重(KG)'?: unknown;
    '项目编码'?: unknown;
    '产品编码查重'?: {
      bizType: "Text" | "Email" | "Barcode" | "Number" | "Progress" | "Currency" | "Rating" | "SingleSelect" | "MultiSelect" | "DateTime" | "Checkbox" | "User" | "Phone" | "Url" | "Attachment" | "Location" | "GroupChat" | "Stage" | "Object" | "SingleLink" | "Lookup" | "DuplexLink" | "CreatedTime" | "ModifiedTime" | "CreatedUser" | "ModifiedUser" | "AutoNumber" | "Formula" | "Button";
      value?: unknown;
    };
    '所属版权'?: string;
    '产品净重(G)'?: unknown;
    '整箱装箱毛重(KG)'?: unknown;
    '装箱规格'?: unknown;
    '信息来源（新建的项目无需填写）'?: string;
    '状态更新时间'?: number;
    '小盒裝盒毛重(G)'?: unknown;
    '中盒裝盒净重(G)'?: unknown;
    '整箱尺寸-高(CM)'?: unknown;
    '零售价'?: number;
    '上市地区'?: string[];
    '上市月份'?: unknown;
    '中盒包裝尺寸(MM)'?: unknown;
    '英文名'?: unknown;
    'IP名称'?: string;
    ''?: unknown;
    '产品大类'?: string;
    '整箱尺寸-长(CM)'?: unknown;
    '品牌审核通过产品序列号'?: unknown;
    '包装大货品牌审核通过时间'?: unknown;
    '商品名称'?: unknown;
    '首批计划入仓时间（实际）'?: unknown;
    '上市季度'?: string;
    '首单数量（个）'?: number;
    '品牌编码'?: unknown;
    '内部产品编码'?: {
      text: string;
      originalValue?: {
        text: string;
        link?: string;
        mentionType?: unknown;
        token?: string;
        type: string;
      }[];
    };
    '产品尺寸(MM)'?: unknown;
    '小盒裝盒净重(G)'?: unknown;
    '中盒裝盒毛重(G)'?: unknown;
    '企划专员'?: number[];
    '产品状态'?: string;
    'sku数/个'?: unknown;
    '项目负责人'?: number[];
    '执行标准'?: unknown;
  };
};

export type DictProductCodeListrecordcommentsInput = {
  recordID: string;
  commentID?: string;
  pageSize?: number;
  pageToken?: string;
};

/**
 * const input: DictProductCodeListrecordcommentsInput = { recordID, commentID, pageSize, ... };
 * capabilityClient.load('dict_product_code').call<DictProductCodeListrecordcommentsOutput>('listRecordComments', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { comments, hasMore, pageToken } = result;
 * 返回值形如：
 *   {"comments":[{"commentID":"示例文本","creator":0,"createTime":0,"isSolved":false,"replies":[{}]}],"hasMore":false,"pageToken":"示例文本"}
 */
export type DictProductCodeListrecordcommentsOutput = {
  comments: {
    commentID: string;
    creator?: number;
    createTime: number;
    isSolved: boolean;
    replies: {
      replyID: string;
      creator?: unknown;
      createTime: unknown;
      content: unknown[];
    }[];
  }[];
  hasMore: boolean;
  pageToken: string;
};

export type DictProductCodeSearchrecordsInput = {
  sort?: {
    fieldName: string;
    desc?: boolean;
  }[];
  filter?: {
    conjunction?: "and" | "or";
    conditions?: {
      fieldName: string;
      operator: "is" | "isNot" | "contains" | "doesNotContain" | "isEmpty" | "isNotEmpty" | "isGreater" | "isGreaterEqual" | "isLess" | "isLessEqual";
      value?: string[];
    }[];
  };
  textFormat?: "plain" | "original";
  pageToken?: string;
  pageSize?: number;
  fieldNames?: string[];
};

/**
 * const input: DictProductCodeSearchrecordsInput = { sort, filter, textFormat, ... };
 * capabilityClient.load('dict_product_code').call<DictProductCodeSearchrecordsOutput>('searchRecords', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { hasMore, pageToken, total, ... } = result;
 * 返回值形如：
 *   {"hasMore":false,"pageToken":"示例文本","total":0,"records":[{"id":"示例文本","record":{"装箱规格":null,"项目编码":null,"IP授权商":null,"产品尺寸(MM)":null,"小盒裝盒毛重(G)":null,"英文名":null,"项目负责人":[],"整箱尺寸-长(CM)":null,"整箱尺寸-宽(CM)":null,"上市地区":[],"产地":"示例文本","上市季度":"示例文本","中盒裝盒净重(G)":null,"产品编码查重":{},"商品名称":null,"产品系列":"示例文本","产品状态":"示例文本","sku数/个":null,"产品图片":[],"首批计划入仓时间（实际）":null,"产品材质":[],"IP名称":"示例文本","所属版权":"示例文本","状态更新时间":0,"上市月份":null,"整箱装箱毛重(KG)":null,"整箱装箱净重(KG)":null,"信息来源（新建的项目无需填写）":"示例文本","内部产品编码":{},"零售价":0,"小盒裝盒净重(G)":null,"中盒裝盒毛重(G)":null,"产品净重(G)":null,"整箱尺寸-高(CM)":null,"品牌编码":null,"品牌审核通过产品序列号":null,"内部产品编码（汇总前）":null,"首单数量（个）":0,"型号":null,"商品代码":null,"产品大类":"示例文本","小盒包裝尺寸(MM)":null,"包装大货品牌审核通过时间":null,"企划专员":[],"首单样品数量（套）":0,"执行标准":null,"":null,"中盒包裝尺寸(MM)":null}}]}
 */
export type DictProductCodeSearchrecordsOutput = {
  hasMore: boolean;
  pageToken?: string;
  total?: number;
  records: {
    id: string;
    record: {
      '装箱规格'?: unknown;
      '项目编码'?: unknown;
      'IP授权商'?: unknown;
      '产品尺寸(MM)'?: unknown;
      '小盒裝盒毛重(G)'?: unknown;
      '英文名'?: unknown;
      '项目负责人'?: number[];
      '整箱尺寸-长(CM)'?: unknown;
      '整箱尺寸-宽(CM)'?: unknown;
      '上市地区'?: string[];
      '产地'?: string;
      '上市季度'?: string;
      '中盒裝盒净重(G)'?: unknown;
      '产品编码查重'?: {
        bizType: "Text" | "Email" | "Barcode" | "Number" | "Progress" | "Currency" | "Rating" | "SingleSelect" | "MultiSelect" | "DateTime" | "Checkbox" | "User" | "Phone" | "Url" | "Attachment" | "Location" | "GroupChat" | "Stage" | "Object" | "SingleLink" | "Lookup" | "DuplexLink" | "CreatedTime" | "ModifiedTime" | "CreatedUser" | "ModifiedUser" | "AutoNumber" | "Formula" | "Button";
        value?: unknown;
      };
      '商品名称'?: unknown;
      '产品系列'?: string;
      '产品状态'?: string;
      'sku数/个'?: unknown;
      '产品图片'?: {
        size: number;
        tmpUrl: string;
        type: string;
        name: string;
      }[];
      '首批计划入仓时间（实际）'?: unknown;
      '产品材质'?: string[];
      'IP名称'?: string;
      '所属版权'?: string;
      '状态更新时间'?: number;
      '上市月份'?: unknown;
      '整箱装箱毛重(KG)'?: unknown;
      '整箱装箱净重(KG)'?: unknown;
      '信息来源（新建的项目无需填写）'?: string;
      '内部产品编码'?: {
        text: string;
        originalValue?: {
          mentionType?: unknown;
          token?: string;
          type: string;
          text: string;
          link?: string;
        }[];
      };
      '零售价'?: number;
      '小盒裝盒净重(G)'?: unknown;
      '中盒裝盒毛重(G)'?: unknown;
      '产品净重(G)'?: unknown;
      '整箱尺寸-高(CM)'?: unknown;
      '品牌编码'?: unknown;
      '品牌审核通过产品序列号'?: unknown;
      '内部产品编码（汇总前）'?: unknown;
      '首单数量（个）'?: number;
      '型号'?: unknown;
      '商品代码'?: unknown;
      '产品大类'?: string;
      '小盒包裝尺寸(MM)'?: unknown;
      '包装大货品牌审核通过时间'?: unknown;
      '企划专员'?: number[];
      '首单样品数量（套）'?: number;
      '执行标准'?: unknown;
      ''?: unknown;
      '中盒包裝尺寸(MM)'?: unknown;
    };
  }[];
};

export type DictProductCodeUpdaterecordcommentInput = {
  content: unknown[];
  recordID: string;
  commentID: string;
  replyID: string;
};

/**
 * const input: DictProductCodeUpdaterecordcommentInput = { content, recordID, commentID, ... };
 * capabilityClient.load('dict_product_code').call<DictProductCodeUpdaterecordcommentOutput>('updateRecordComment', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { commentID, replyID } = result;
 * 返回值形如：
 *   {"commentID":"示例文本","replyID":"示例文本"}
 */
export type DictProductCodeUpdaterecordcommentOutput = {
  commentID: string;
  replyID: string;
};
// ---- end:dict_product_code ----