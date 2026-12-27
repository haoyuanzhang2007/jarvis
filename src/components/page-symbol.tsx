import {
  FileText, Notebook, CalendarDays, CalendarCheck, BookOpen, Book, BookMarked, Bookmark,
  Library, GraduationCap, School, Backpack, PencilRuler, PenTool, Pencil, Highlighter,
  StickyNote, Paperclip, ListTodo, ListChecks, ClipboardList, ClipboardCheck, CheckSquare, SquarePen,
  Folder, FolderOpen, Files, Archive, Inbox, LayoutDashboard, LayoutGrid, Columns3,
  Table2, Database, ChartColumn, ChartPie, TrendingUp, Presentation, Target, Flag,
  Tag, Tags, Briefcase, Calculator, Wallet, CreditCard, ShoppingBag, Users,
  UserRound, Handshake, Contact, MessageCircle, Mail, Send, Megaphone, Bell,
  Phone, Globe, Map, MapPin, Compass, Navigation, Plane, Car,
  Train, Bike, Ship, House, Building, Landmark, Store, Trees,
  Mountain, Tent, TreePine, Flower2, Leaf, Sprout, Apple, Coffee,
  Cake, Pizza, Cherry, Sun, Moon, Cloud, CloudSun, CloudRain,
  Snowflake, Rainbow, Umbrella, Waves, Flame, Zap, Droplets, Star,
  Heart, Smile, Laugh, Gift, Trophy, Medal, Crown, ThumbsUp,
  Sparkles, Gem, Lightbulb, Rocket, Puzzle, Brain, Atom, FlaskConical,
  Microscope, Dna, Magnet, Telescope, Code, CodeXml, Terminal, Laptop,
  Monitor, Smartphone, Camera, Image, Video, Film, Music, Headphones,
  Mic, Palette, Brush, Gamepad2, Dice5, Dumbbell, Activity, Stethoscope,
  Pill, Hospital, PawPrint, Cat, Dog, Bird, Fish, Rabbit,
  Ghost, Bot, HeartPulse, Server, Cpu, HardDrive, Key, Lock,
  Shield, Settings, Wrench, Hammer, Scissors, Ruler, Timer, Clock,
  Hourglass, Watch, Repeat, RefreshCw, Infinity, Plus, Minus, Check,
  X, CircleCheck, CircleX, CircleHelp, Info, TriangleAlert, Search, Link,
  ExternalLink, ArrowRight, ArrowUpRight, ArrowDown, CircleArrowRight, Square, Circle, Triangle,
  Hexagon, Shapes, Box, Package, Layers,
  type LucideIcon,
} from "lucide-react";
import { decodeSymbol, SYMBOL_TONES, type SymbolName } from "@/lib/page-visuals";

export const pageSymbols: Record<SymbolName, LucideIcon> = {
  FileText, Notebook, CalendarDays, CalendarCheck, BookOpen, Book, BookMarked, Bookmark,
  Library, GraduationCap, School, Backpack, PencilRuler, PenTool, Pencil, Highlighter,
  StickyNote, Paperclip, ListTodo, ListChecks, ClipboardList, ClipboardCheck, CheckSquare, SquarePen,
  Folder, FolderOpen, Files, Archive, Inbox, LayoutDashboard, LayoutGrid, Columns3,
  Table2, Database, ChartColumn, ChartPie, TrendingUp, Presentation, Target, Flag,
  Tag, Tags, Briefcase, Calculator, Wallet, CreditCard, ShoppingBag, Users,
  UserRound, Handshake, Contact, MessageCircle, Mail, Send, Megaphone, Bell,
  Phone, Globe, Map, MapPin, Compass, Navigation, Plane, Car,
  Train, Bike, Ship, House, Building, Landmark, Store, Trees,
  Mountain, Tent, TreePine, Flower2, Leaf, Sprout, Apple, Coffee,
  Cake, Pizza, Cherry, Sun, Moon, Cloud, CloudSun, CloudRain,
  Snowflake, Rainbow, Umbrella, Waves, Flame, Zap, Droplets, Star,
  Heart, Smile, Laugh, Gift, Trophy, Medal, Crown, ThumbsUp,
  Sparkles, Gem, Lightbulb, Rocket, Puzzle, Brain, Atom, FlaskConical,
  Microscope, Dna, Magnet, Telescope, Code, CodeXml, Terminal, Laptop,
  Monitor, Smartphone, Camera, Image, Video, Film, Music, Headphones,
  Mic, Palette, Brush, Gamepad2, Dice5, Dumbbell, Activity, Stethoscope,
  Pill, Hospital, PawPrint, Cat, Dog, Bird, Fish, Rabbit,
  Ghost, Bot, HeartPulse, Server, Cpu, HardDrive, Key, Lock,
  Shield, Settings, Wrench, Hammer, Scissors, Ruler, Timer, Clock,
  Hourglass, Watch, Repeat, RefreshCw, Infinity, Plus, Minus, Check,
  X, CircleCheck, CircleX, CircleHelp, Info, TriangleAlert, Search, Link,
  ExternalLink, ArrowRight, ArrowUpRight, ArrowDown, CircleArrowRight, Square, Circle, Triangle,
  Hexagon, Shapes, Box, Package, Layers,
};

export function PageSymbol({ value }: { value: string }) {
  const symbol = decodeSymbol(value);
  if (!symbol) return null;
  const Glyph = pageSymbols[symbol.name];
  return <Glyph color={SYMBOL_TONES[symbol.tone]} width="1em" height="1em" aria-hidden />;
}
