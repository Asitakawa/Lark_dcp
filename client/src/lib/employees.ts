import { UserService } from '@lark-apaas/client-toolkit/tools/services';
import { getI18nText } from '@client/src/components/business-ui/utils/user';
const directory=new UserService();
export type Employee={id:string;name:string;department:string};
export async function findEmployees(query:string):Promise<Employee[]> {
  const response=await directory.searchUsers({query,pageSize:30,searchExternalContact:false});
  if (!response?.data?.userList) throw new Error('通讯录查询失败');
  return response.data.userList.filter(u=>u.userType==='_employee' && u.userID).map(u=>({
    id:String(u.userID),name:getI18nText(u.name),department:getI18nText(u.department?.name),
  }));
}
