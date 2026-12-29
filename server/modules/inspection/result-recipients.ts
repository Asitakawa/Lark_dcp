import { BadRequestException } from '@nestjs/common';
import type { AuthNPaasService } from '@lark-apaas/fullstack-nestjs-core';
import type { ResultRecipient } from '@shared/runtime';

export async function verifyRecipients(people:ResultRecipient[],auth:AuthNPaasService) {
  const ids=new Set<string>();
  const employees=new Set<string>();
  const verified:ResultRecipient[]=[];
  for(const person of people){
    if(typeof person?.id!=='string'||!/^\d{1,32}$/.test(person.id)||ids.has(person.id))
      throw new BadRequestException('请选择有效且不重复的员工');
    ids.add(person.id);
    const [[user],[employee]]=await Promise.all([auth.listUsersByIds([person.id]),auth.getBatchLarkUserIds([person.id])]);
    const name=(user?.name?.zh_cn||user?.name?.en_us||'').trim();
    if(!name || name!==person.name || !employee || employees.has(employee) ||
        (await auth.getBatchMiaodaUserIds([employee]))[0]!==person.id)
      throw new BadRequestException('无法核验飞书员工，请重新搜索选择');
    employees.add(employee);
    verified.push({id:person.id,name});
  }
  return verified;
}
