import {MenuPage} from "../../../components/discover";
export default async function Page({params}:{params:Promise<{id:string}>}){return <MenuPage id={(await params).id}/>}