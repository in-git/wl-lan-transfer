import { Select as HeroSelect, SelectItem as HeroSelectItem } from '@heroui/react'

const Select = HeroSelect
const SelectItem = HeroSelectItem
const SelectValue = ({ children }: { children?: React.ReactNode }) => <>{children}</>
const SelectTrigger = ({ children }: { children?: React.ReactNode }) => <>{children}</>
const SelectContent = ({ children }: { children?: React.ReactNode }) => <>{children}</>

export { Select, SelectValue, SelectTrigger, SelectContent, SelectItem }
