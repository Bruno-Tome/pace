interface TSchema {
}
declare function IsKind<Kind extends string>(value: unknown, kind: Kind): value is {
    ['~kind']: Kind;
};
declare function IsSchema(value: unknown): value is TSchema;
interface TSchemaOptions {
    /**
     * Allows for additional, unlisted properties to be included, typically for extensibility.
     */
    [key: PropertyKey]: unknown;
    /**
     * Specifies the URI of a JSON Schema that the current schema adheres to.
     */
    $schema?: string;
    /**
     * A URI that serves as a unique identifier for the schema.
     */
    $id?: string;
    /**
     * A short explanation about the purpose of the data described by the schema.
     */
    title?: string;
    /**
     * A detailed explanation of the data described by the schema.
     */
    description?: string;
    /**
     * A default value for the data, used when no value is provided.
     */
    default?: unknown;
    /**
     * Provides one or more examples of valid data conforming to the schema.
     */
    examples?: unknown;
    /**
     * Indicates that the data should only be readable and not modified.
     */
    readOnly?: boolean;
    /**
     * Indicates that the data should only be writable and not read back.
     */
    writeOnly?: boolean;
    /**
     * A schema to apply conditionally: if the data validates against this schema, 'then' applies.
     */
    if?: TSchema;
    /**
     * A schema to apply if the data validates against the 'if' schema.
     */
    then?: TSchema;
    /**
     * A schema to apply if the data does not validate against the 'if' schema.
     */
    else?: TSchema;
}
interface TObjectOptions extends TSchemaOptions {
    /**
     * Defines whether additional properties are allowed beyond those explicitly defined in `properties`.
     */
    additionalProperties?: TSchema | boolean;
    /**
     * The minimum number of properties required in the object.
     */
    minProperties?: number;
    /**
     * The maximum number of properties allowed in the object.
     */
    maxProperties?: number;
    /**
     * Defines conditional requirements for properties.
     */
    dependencies?: Record<string, boolean | TSchema | string[]>;
    /**
     * Specifies properties that *must* be present if a given property is present.
     */
    dependentRequired?: Record<string, string[]>;
    /**
     * Defines schemas that apply if a specific property is present.
     */
    dependentSchemas?: Record<string, TSchema>;
    /**
     * Maps regular expressions to schemas properties matching a pattern must validate against the schema.
     */
    patternProperties?: Record<string, TSchema>;
    /**
     * A schema that all property names within the object must validate against.
     */
    propertyNames?: TSchema;
}
interface TArrayOptions extends TSchemaOptions {
    /**
     * The minimum number of items allowed in the array.
     */
    minItems?: number;
    /**
     * The maximum number of items allowed in the array.
     */
    maxItems?: number;
    /**
     * A schema that at least one item in the array must validate against.
     */
    contains?: TSchema;
    /**
     * The minimum number of array items that must validate against the `contains` schema.
     */
    minContains?: number;
    /**
     * The maximum number of array items that may validate against the `contains` schema.
     */
    maxContains?: number;
    /**
     * An array of schemas, where each schema in `prefixItems` validates against items at corresponding positions from the beginning of the array.
     */
    prefixItems?: TSchema[];
    /**
     * If `true`, all items in the array must be unique.
     */
    uniqueItems?: boolean;
}
interface TTupleOptions extends TArrayOptions {
    /**
     * A schema to apply to any items in the array that were not validated by `prefixItems` or `items`. If `false`, no additional items are allowed.
     */
    unevaluatedItems?: TSchema | boolean;
}
interface TIntersectOptions extends TSchemaOptions {
    /**
     * A schema to apply to any properties in the object that were not validated by other keywords like `properties`, `patternProperties`, or `additionalProperties`. If `false`, no additional properties are allowed.
     */
    unevaluatedProperties?: TSchema | boolean;
}
interface TNumberOptions extends TSchemaOptions {
    /**
     * Specifies an exclusive upper limit for the number (number must be less than this value).
     */
    exclusiveMaximum?: number | bigint;
    /**
     * Specifies an exclusive lower limit for the number (number must be greater than this value).
     */
    exclusiveMinimum?: number | bigint;
    /**
     * Specifies an inclusive upper limit for the number (number must be less than or equal to this value).
     */
    maximum?: number | bigint;
    /**
     * Specifies an inclusive lower limit for the number (number must be greater than or equal to this value).
     */
    minimum?: number | bigint;
    /**
     * Specifies that the number must be a multiple of this value.
     */
    multipleOf?: number | bigint;
}
type TFormat = 'date-time' | 'date' | 'duration' | 'email' | 'hostname' | 'idn-email' | 'idn-hostname' | 'ipv4' | 'ipv6' | 'iri-reference' | 'iri' | 'json-pointer-uri-fragment' | 'json-pointer' | 'json-string' | 'regex' | 'relative-json-pointer' | 'time' | 'uri-reference' | 'uri-template' | 'uri' | 'url' | 'uuid' | ({} & string);
interface TStringOptions extends TSchemaOptions {
    /**
     * Specifies the expected string format. May also be a custom format string.
     */
    format?: TFormat;
    /**
     * Specifies the minimum number of characters allowed in the string.
     * Must be a non-negative integer.
     */
    minLength?: number;
    /**
     * Specifies the maximum number of characters allowed in the string.
     * Must be a non-negative integer.
     */
    maxLength?: number;
    /**
     * Specifies a regular expression pattern that the string value must match.
     * Can be provided as a string (ECMA-262 regex syntax) or a `RegExp` object.
     */
    pattern?: string | RegExp;
}

/** Represents a deferred action. */
interface TDeferred<Action extends string = string, Types extends TSchema[] = TSchema[]> extends TSchema {
    '~kind': 'Deferred';
    type: 'deferred';
    action: Action;
    parameters: Types;
    options: TSchemaOptions;
}

type StaticCodec<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Type extends TSchema, Decoded extends unknown> = (Direction extends 'Decode' ? Decoded : StaticType<Direction, Context, This, Omit<Type, '~codec'>>);
type TDecodeCallback<Encoded extends unknown, Decoded = unknown> = (input: Encoded) => Decoded;
type TEncodeCallback<Encoded extends unknown, Decoded = unknown> = (input: Decoded) => Encoded;
type TCodec<Type extends TSchema = TSchema, Decoded extends unknown = unknown> = Type & {
    '~codec': {
        encode: TDecodeCallback<unknown, Decoded>;
        decode: TEncodeCallback<unknown, Decoded>;
    };
};
declare class EncodeBuilder<Type extends TSchema, Encoded extends unknown, Decoded extends unknown> {
    private readonly type;
    private readonly decode;
    constructor(type: Type, decode: globalThis.Function);
    Encode(callback: TEncodeCallback<Encoded, Decoded>): TCodec<Type, Decoded>;
}
declare class DecodeBuilder<Type extends TSchema, Encoded extends unknown> {
    private readonly type;
    constructor(type: Type);
    Decode<Callback extends TDecodeCallback<Encoded, unknown>>(callback: Callback): EncodeBuilder<Type, Encoded, ReturnType<Callback>>;
}
/** Creates a bi-directional Codec. Codec functions are called on Value.Decode and Value.Encode. */
declare function Codec<Type extends TSchema>(type: Type): DecodeBuilder<Type, StaticDecode<Type>>;
/** Createsa  uni-directional Codec with Decode only. The Decode function is called on Value.Decode */
declare function Decode$1<Type extends TSchema, Callback extends TDecodeCallback<StaticDecode<Type>, unknown>>(type: Type, callback: Callback): TCodec<Type, ReturnType<Callback>>;
/** Creates a uni-directional Codec with Encode only. The Encode function is called on Value.Encode */
declare function Encode$1<Type extends TSchema>(type: Type, callback: TEncodeCallback<StaticDecode<Type>, unknown>): TCodec<Type, unknown>;
declare function IsCodec(value: unknown): value is TCodec;

type StaticAny = any;
/** Represents a Any type. */
interface TAny extends TSchema {
    '~kind': 'Any';
}
/** Creates a Any type. */
declare function Any(options?: TSchemaOptions): TAny;
/** Returns true if the given value is a TAny. */
declare function IsAny(value: unknown): value is TAny;

type TImmutable<Type extends TSchema = TSchema> = (Type & {
    '~immutable': true;
});
/** Applies an Immutable modifier to the given type. */
declare function Immutable<Type extends TSchema>(type: Type): TAddImmutable<Type>;
/** Returns true if the given value is a TImmutable */
declare function IsImmutable(value: unknown): value is TImmutable<TSchema>;

type StaticArray<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Array extends TSchema, Item extends TSchema, Result extends readonly unknown[] = Array extends TImmutable ? readonly StaticType<Direction, Context, This, Item>[] : StaticType<Direction, Context, This, Item>[]> = Result;
/** Represents an Array type. */
interface TArray<Type extends TSchema = TSchema> extends TSchema {
    '~kind': 'Array';
    type: 'array';
    items: Type;
}
/** Creates an Array type. */
declare function _Array_<Type extends TSchema>(items: Type, options?: TArrayOptions): TArray<Type>;

/** Returns true if the given value is a TArray. */
declare function IsArray(value: unknown): value is TArray;

declare const BigIntPattern = "-?(?:0|[1-9][0-9]*)n";
type StaticBigInt = bigint;
/** Represents a BigInt type. */
interface TBigInt$1 extends TSchema {
    '~kind': 'BigInt';
    type: 'bigint';
}
/** Creates a BigInt type. */
declare function BigInt(options?: TNumberOptions): TBigInt$1;
/** Returns true if the given value is a TBigInt. */
declare function IsBigInt(value: unknown): value is TBigInt$1;

type StaticBoolean = boolean;
/** Represents a Boolean type. */
interface TBoolean extends TSchema {
    '~kind': 'Boolean';
    type: 'boolean';
}
/** Creates a Boolean type. */
declare function Boolean(options?: TSchemaOptions): TBoolean;
/** Returns true if the given value is a TBoolean. */
declare function IsBoolean(value: unknown): value is TBoolean;

/** Creates a deferred AddReadonly action. */
type TAddReadonlyDeferred<Type extends TSchema> = (TDeferred<'AddReadonly', [Type]>);
/** Applies an AddReadonly action to a type. */
type TAddReadonly<Type extends TSchema> = (TAddReadonlyAction<Type>);

type TReadonly$1<Type extends TSchema = TSchema> = (Type & {
    '~readonly': true;
});
/** Applies an Readonly property modifier to the given type. */
declare function Readonly$1<Type extends TSchema>(type: Type): TAddReadonly<Type>;
/** Returns true if the given value is a TReadonly */
declare function IsReadonly(value: unknown): value is TReadonly$1<TSchema>;

type TAddReadonlyAction<Type extends TSchema, Result extends TSchema = '~readonly' extends keyof Type ? Type : TReadonly$1<Type>> = Result;
type TAddReadonlyInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TAddReadonlyAction<InstantiateType>;

type StaticUnknown = unknown;
/** Represents an Unknown type. */
interface TUnknown extends TSchema {
    '~kind': 'Unknown';
}
/** Creates an Unknown type. */
declare function Unknown(options?: TSchemaOptions): TUnknown;
/** Returns true if the given value is TUnknown. */
declare function IsUnknown(value: unknown): value is TUnknown;

/** Represents a Generic parameter. */
interface TParameter$1<Name extends string = string, Extends extends TSchema = TSchema, Equals extends TSchema = TSchema> extends TSchema {
    '~kind': 'Parameter';
    name: Name;
    extends: Extends;
    equals: Equals;
}
/** Creates a Parameter type. */
declare function Parameter<Name extends string, Extends extends TSchema, Equals extends TSchema>(name: Name, extends_: Extends, equals: Equals): TParameter$1<Name, Extends, Equals>;
/** Creates a Parameter type. */
declare function Parameter<Name extends string, Extends extends TSchema, Equals extends TSchema>(name: Name, extends_: Extends): TParameter$1<Name, Extends, Extends>;
/** Creates a Parameter type. */
declare function Parameter<Name extends string>(name: Name): TParameter$1<Name, TUnknown, TUnknown>;
/** Returns true if the given value is TParameter. */
declare function IsParameter(value: unknown): value is TParameter$1;

type CanonicalContext<Context extends TProperties> = (PropertyKey extends keyof Context ? {} : Context);
type StaticRef<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Ref extends string, Target extends TSchema = Ref extends keyof Context ? Context[Ref] : TUnknown, Result extends unknown = StaticType<Direction, CanonicalContext<Context>, This, Target>> = Result;
/** Represents a type reference. */
interface TRef<Ref extends string = string> extends TSchema {
    '~kind': 'Ref';
    $ref: Ref;
}
/** Creates a Ref type. */
declare function Ref<Ref extends string>(ref: Ref, options?: TSchemaOptions): TRef<Ref>;
/** Returns true if the given value is TRef. */
declare function IsRef(value: unknown): value is TRef;

/** Represents a callable Generic type. */
interface TGeneric<Parameters extends TParameter$1[] = TParameter$1[], Expression extends TSchema = TSchema> extends TSchema {
    '~kind': 'Generic';
    type: 'generic';
    parameters: Parameters;
    expression: Expression;
}
/** Creates a Generic type. */
declare function Generic<Parameters extends TParameter$1[], Expression extends TSchema>(parameters: [...Parameters], expression: Expression): TGeneric<Parameters, Expression>;
/** Returns true if the given value is a TGeneric. */
declare function IsGeneric(value: unknown): value is TGeneric;

declare const NeverPattern = "(?!)";
type StaticNever = never;
/** Represents a Never type. */
interface TNever extends TSchema {
    '~kind': 'Never';
    not: {};
}
/** Creates a Never type. */
declare function Never(options?: TSchemaOptions): TNever;
/** Returns true if the given value is TNever. */
declare function IsNever(value: unknown): value is TNever;

type StaticObject<Direction extends StaticDirection, Context extends TProperties, _This extends TProperties, Properties extends TProperties, Result = keyof Properties extends never ? object : StaticProperties<Direction, Context, Properties, Properties>> = Result;
/** Represents an Object type. */
interface TObject<Properties extends TProperties = TProperties> extends TSchema {
    '~kind': 'Object';
    type: 'object';
    properties: Properties;
    required: TRequiredArray<Properties>;
}
/** Creates an Object type. */
declare function _Object_<Properties extends TProperties>(properties: Properties, options?: TObjectOptions): TObject<Properties>;

/** Returns true if the given value is TObject. */
declare function IsObject(value: unknown): value is TObject;

/** Applies a Refine check to the given type. */
type TRefineAdd<Type extends TSchema = TSchema> = ('~refine' extends keyof Type ? Type : TRefine<Type>);
/** Represents a type with embedded Refine check. */
type TRefine<Type extends TSchema = TSchema> = (Type & {
    '~refine': TRefinement<unknown>[];
});
type TRefineCheckCallback<Value extends unknown = unknown> = (value: Value) => boolean;
type TRefineErrorCallback<Value extends unknown = unknown> = (value: Value) => string;
interface TRefinement<Value extends unknown = unknown> {
    check: TRefineCheckCallback<Value>;
    error: TRefineErrorCallback<Value>;
}
/** Refines a type with an explicit check */
declare function Refine<Type extends TSchema, Value = Static<Type>>(type: Type, check: TRefineCheckCallback<Value>, error: TRefineErrorCallback<Value>): TRefineAdd<Type>;
/** Refines a type with an explicit check */
declare function Refine<Type extends TSchema, Value = Static<Type>>(type: Type, check: TRefineCheckCallback<Value>): TRefineAdd<Type>;
/** Returns true if the given value is a TRefine. */
declare function IsRefine(value: unknown): value is TRefine;

type CyclicEntry<Defs extends TProperties, Key extends string, Target extends TSchema = Defs[Key], Result extends TSchema = (Target extends {
    terminate: true;
} ? TAny : Target extends TObject ? Target : Target extends TRef ? TCyclic<Defs, Key> : TCyclic<Defs & {
    [_ in Key]: Target & {
        terminate: true;
    };
}, Key>)> = Result;
type CyclicContext<Defs extends TProperties> = {
    [Key in Extract<keyof Defs, string>]: CyclicEntry<Defs, Key>;
};
type CyclicTerminate<Defs extends TProperties, Key extends string, Target extends TSchema = Defs[Key], Result extends TProperties = Defs & {
    [_ in Key]: Target & {
        terminate: true;
    };
}> = Result;
type CyclicScope<Defs extends TProperties, Marked extends TProperties, Target extends TSchema, Result extends TProperties = Target extends TObject ? CyclicContext<Defs> : CyclicContext<Marked>> = Result;
type StaticCyclic<Direction extends StaticDirection, /* unused */ Context extends TProperties, This extends TProperties, Defs extends TProperties, Ref extends string, Marked extends TProperties = Defs, Target extends TSchema = Ref extends keyof Marked ? Marked[Ref] : TUnknown, Result extends unknown = (Target extends TRef<infer Alias extends string> ? Target extends {
    terminate: true;
} ? StaticAny : StaticCyclic<Direction, Context, This, Defs, Alias, CyclicTerminate<Marked, Ref>> : StaticType<Direction, CyclicScope<Defs, Marked, Target>, This, Target>)> = Result;
/** Represents a Cyclic type. */
interface TCyclic<Defs extends TProperties = TProperties, Ref extends string = string> extends TSchema {
    '~kind': 'Cyclic';
    $defs: Defs;
    $ref: Ref;
}
/** Creates a Cyclic type. */
declare function Cyclic<Defs extends TProperties, Ref extends string>($defs: Defs, $ref: Ref, options?: TSchemaOptions): TCyclic<Defs, Ref>;
/** Returns true if the given value is a TCyclic. */
declare function IsCyclic(value: unknown): value is TCyclic;

type TUnionToIntersect<U> = (U extends unknown ? (arg: U) => 0 : never) extends (arg: infer I) => 0 ? I : never;
type TUnionLast<U> = TUnionToIntersect<U extends unknown ? (x: U) => 0 : never> extends (x: infer L) => 0 ? L : never;
type TUnionToTuple<U, Result extends unknown[] = [], R = TUnionLast<U>> = [U] extends [never] ? Result : TUnionToTuple<Exclude<U, R>, [Extract<U, R>, ...Result]>;

type TTypeScriptEnumLike = Record<PropertyKey, TEnumValue>;
type TReduceEnumValues<Keys extends string[], Type extends TTypeScriptEnumLike, Result extends TEnumValue[] = []> = (Keys extends [infer Left extends string, ...infer Right extends string[]] ? TReduceEnumValues<Right, Type, [...Result, Type[Left]]> : Result);
type TTypeScriptEnumToEnumValues<Type extends TTypeScriptEnumLike, EnumKeys extends string[] = TUnionToTuple<Extract<keyof Type, string>>, Elements extends TEnumValue[] = TReduceEnumValues<EnumKeys, Type>> = Elements;

type StaticEnum<Values extends TEnumValue[]> = (Values[number]);
type TEnumValue = string | number;
/** Returns true if the given value is a EnumValue */
declare function IsEnumValue(value: unknown): value is TEnumValue;
/** Represents an Enum type. */
interface TEnum<Values extends TEnumValue[] = TEnumValue[]> extends TSchema {
    '~kind': 'Enum';
    enum: Values;
}
/** Creates an Enum type. */
declare function Enum<Values extends TEnumValue[]>(values: readonly [...Values], options?: TSchemaOptions): TEnum<Values>;
/** Creates an Enum type from a TypeScript enum declaration. */
declare function Enum<Enum extends TTypeScriptEnumLike>(value: Enum, options?: TSchemaOptions): TEnum<TTypeScriptEnumToEnumValues<Enum>>;
/** Returns true if the given value is a TEnum. */
declare function IsEnum(value: unknown): value is TEnum;

/** Represents a Identifier. */
interface TIdentifier<Name extends string = string> extends TSchema {
    '~kind': 'Identifier';
    type: 'identifier';
    name: Name;
}
/** Creates an Identifier. */
declare function Identifier<Name extends string>(name: Name): TIdentifier<Name>;
/** Returns true if the given value is a TIdentifier. */
declare function IsIdentifier(value: unknown): value is TIdentifier;

type StaticDependent<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, If extends TSchema, Then extends TSchema, Else extends TSchema, StaticIf extends unknown = StaticType<Direction, Context, This, If>, StaticThen extends unknown = StaticType<Direction, Context, This, Then>, StaticElse extends unknown = StaticType<Direction, Context, This, Else>, Result extends unknown = (StaticIf & StaticThen) | Exclude<StaticElse, StaticIf>> = Result;
/** Represents a Dependent Type */
interface TDependent$1<If extends TSchema = TSchema, Then extends TSchema = TSchema, Else extends TSchema = TSchema> extends TSchema {
    '~kind': 'Dependent';
    if: If;
    then: Then;
    else: Else;
}
/** Creates a Dependent type */
declare function Dependent<If extends TSchema, Then extends TSchema, Else extends TSchema>(if_: If, then_: Then, else_: Else, options?: TSchemaOptions): TDependent$1<If, Then, Else>;
/** Returns true if the given value is TDependent. */
declare function IsDependent(value: unknown): value is TDependent$1;

/** Represents an Infer instruction. */
interface TInfer<Name extends string = string, Extends extends TSchema = TSchema> extends TSchema {
    '~kind': 'Infer';
    type: 'infer';
    name: Name;
    extends: Extends;
}
/** Creates an Infer instruction. */
declare function Infer<Name extends string, Extends extends TSchema>(name: Name, extends_: Extends): TInfer<Name, Extends>;
/** Creates an Infer instruction. */
declare function Infer<Name extends string>(name: Name): TInfer<Name, TUnknown>;
/** Returns true if the given value is TInfer. */
declare function IsInfer(value: unknown): value is TInfer;

declare const IntegerPattern = "-?(?:0|[1-9][0-9]*)";
type StaticInteger = number;
/** Represents an integer type. */
interface TInteger$1 extends TSchema {
    '~kind': 'Integer';
    type: 'integer';
}
/** Creates a Integer type. */
declare function Integer(options?: TNumberOptions): TInteger$1;
/** Returns true if the given value is TInteger. */
declare function IsInteger(value: unknown): value is TInteger$1;

type StaticIntersect<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Types extends TSchema[], Result extends unknown = unknown> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? StaticIntersect<Direction, Context, This, Right, Result & StaticType<Direction, Context, This, Left>> : Result);
/** Represents a logical Intersect type. */
interface TIntersect<Types extends TSchema[] = TSchema[]> extends TSchema {
    '~kind': 'Intersect';
    allOf: Types;
}
/** Creates a Intersect type. */
declare function Intersect<Types extends TSchema[]>(types: [...Types], options?: TIntersectOptions): TIntersect<Types>;
/** Returns true if the given value is TIntersect. */
declare function IsIntersect(value: unknown): value is TIntersect;

type StaticLiteral<Value extends TLiteralValue> = (Value);
type TLiteralTypeName<Value extends TLiteralValue> = (Value extends bigint ? 'bigint' : Value extends boolean ? 'boolean' : Value extends number ? 'number' : Value extends string ? 'string' : never);
type TLiteralValue = string | number | boolean | bigint;
/** Represents a Literal type. */
interface TLiteral<Value extends TLiteralValue = TLiteralValue> extends TSchema {
    '~kind': 'Literal';
    type: TLiteralTypeName<Value>;
    const: Value;
}
/** Creates a Literal type. */
declare function Literal<Value extends TLiteralValue>(value: Value, options?: TSchemaOptions): TLiteral<Value>;
/** Returns true if the given value is TLiteral. */
declare function IsLiteral(value: unknown): value is TLiteral;

type StaticNull = null;
/** Represents a Null type. */
interface TNull extends TSchema {
    '~kind': 'Null';
    type: 'null';
}
/** Creates a Null type. */
declare function Null(options?: TSchemaOptions): TNull;
/** Returns true if the given value is TNull. */
declare function IsNull(value: unknown): value is TNull;

declare const NumberPattern = "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?";
type StaticNumber = number;
/** Represents a Number type. */
interface TNumber$1 extends TSchema {
    '~kind': 'Number';
    type: 'number';
}
/** Creates a Number type. */
declare function Number(options?: TNumberOptions): TNumber$1;
/** Returns true if the given value is a TNumber. */
declare function IsNumber(value: unknown): value is TNumber$1;

type StaticSymbol = symbol;
/** Represents a Symbol type. */
interface TSymbol extends TSchema {
    '~kind': 'Symbol';
    type: 'symbol';
}
/** Creates a Symbol type. */
declare function Symbol(options?: TSchemaOptions): TSymbol;
/** Returns true if the given value is TSymbol. */
declare function IsSymbol(value: unknown): value is TSymbol;

declare const StringPattern = ".*";
type StaticString = string;
/** Represents a String type. */
interface TString$1 extends TSchema {
    '~kind': 'String';
    type: 'string';
}
/** Creates a String type. */
declare function String(options?: TStringOptions): TString$1;
/** Returns true if the given value is TString. */
declare function IsString(value: unknown): value is TString$1;

type TUnreachable = never;

type ObjectLike$4 = Record<PropertyKey, any>;
/** Performs an Object assign using the Left and Right object types. */
type TAssign<Left extends ObjectLike$4, Right extends ObjectLike$4, Assigned extends ObjectLike$4 = Omit<Left, keyof Right> & Right> = {
    [Key in keyof Assigned]: Assigned[Key];
} & {};
/** Performs an Object assign using the Left and Right object types. */
declare function Assign<Left extends ObjectLike$4, Right extends ObjectLike$4>(left: Left, right: Right): TAssign<Left, Right>;

type ObjectLike$3 = Record<PropertyKey, any>;
/** Returns a shallow clone of the given object. */
declare function Clone$1<Value extends ObjectLike$3 = ObjectLike$3>(value: Value): Value;

type ObjectLike$2 = Record<PropertyKey, any>;
/** Creates an object with hidden, enumerable, and optional property sets. */
declare function Create$1(hidden: ObjectLike$2, enumerable: ObjectLike$2, options?: ObjectLike$2): ObjectLike$2;

type ObjectLike$1 = Record<PropertyKey, any>;
/** Discards property keys from the given object. */
declare function Discard(value: ObjectLike$1, propertyKeys: PropertyKey[]): ObjectLike$1;

interface TMetrics {
    /** The number of times Assign() was called */
    assign: number;
    /** The number of times Create() was called */
    create: number;
    /** The number of times Clone() was called */
    clone: number;
    /** The number of times Discard() was called */
    discard: number;
    /** The number of times Update() was called */
    update: number;
}
/** TypeBox instantiation metrics */
declare const Metrics: TMetrics;

type ObjectLike = Record<PropertyKey, any>;
/** Updates an existing type with additional hidden and enumerable properties while preserving property configuration. */
declare function Update$1(current: ObjectLike, hidden: ObjectLike, enumerable: ObjectLike): ObjectLike;

declare const memory_d_Assign: typeof Assign;
declare const memory_d_Discard: typeof Discard;
declare const memory_d_Metrics: typeof Metrics;
type memory_d_TAssign<Left extends ObjectLike$4, Right extends ObjectLike$4, Assigned extends ObjectLike$4 = Omit<Left, keyof Right> & Right> = TAssign<Left, Right, Assigned>;
type memory_d_TMetrics = TMetrics;
declare namespace memory_d {
  export { memory_d_Assign as Assign, Clone$1 as Clone, Create$1 as Create, memory_d_Discard as Discard, memory_d_Metrics as Metrics, Update$1 as Update };
  export type { memory_d_TAssign as TAssign, memory_d_TMetrics as TMetrics };
}

type TIntrinsicOrCall<Target extends string, Parameters extends TSchema[]> = ([
    Target,
    Parameters
] extends ['Array', [infer Type extends TSchema]] ? TArray<Type> : [
    Target,
    Parameters
] extends ['Capitalize', [infer Type extends TSchema]] ? TCapitalizeDeferred<Type> : [
    Target,
    Parameters
] extends ['ConstructorParameters', [infer Type extends TSchema]] ? TConstructorParametersDeferred<Type> : [
    Target,
    Parameters
] extends ['Evaluate', [infer Type extends TSchema]] ? TEvaluateDeferred<Type> : [
    Target,
    Parameters
] extends ['Exclude', [infer Left extends TSchema, infer Right extends TSchema]] ? TExcludeDeferred<Left, Right> : [
    Target,
    Parameters
] extends ['Extract', [infer Left extends TSchema, infer Right extends TSchema]] ? TExtractDeferred<Left, Right> : [
    Target,
    Parameters
] extends ['Index', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TIndexDeferred<Type, Indexer> : [
    Target,
    Parameters
] extends ['InstanceType', [infer Type extends TSchema]] ? TInstanceTypeDeferred<Type> : [
    Target,
    Parameters
] extends ['KeyOf', [infer Type extends TSchema]] ? TKeyOfDeferred<Type> : [
    Target,
    Parameters
] extends ['Lowercase', [infer Type extends TSchema]] ? TLowercaseDeferred<Type> : [
    Target,
    Parameters
] extends ['NonNullable', [infer Type extends TSchema]] ? TNonNullableDeferred<Type> : [
    Target,
    Parameters
] extends ['Omit', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TOmitDeferred<Type, Indexer> : [
    Target,
    Parameters
] extends ['Parameters', [infer Type extends TSchema]] ? TParametersDeferred<Type> : [
    Target,
    Parameters
] extends ['Partial', [infer Type extends TSchema]] ? TPartialDeferred<Type> : [
    Target,
    Parameters
] extends ['Pick', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TPickDeferred<Type, Indexer> : [
    Target,
    Parameters
] extends ['Readonly', [infer Type extends TSchema]] ? TReadonlyObjectDeferred<Type> : [
    Target,
    Parameters
] extends ['Record', [infer Key extends TSchema, infer Value extends TSchema]] ? TRecordDeferred<Key, Value> : [
    Target,
    Parameters
] extends ['Required', [infer Type extends TSchema]] ? TRequiredDeferred<Type> : [
    Target,
    Parameters
] extends ['ReturnType', [infer Type extends TSchema]] ? TReturnTypeDeferred<Type> : [
    Target,
    Parameters
] extends ['Uncapitalize', [infer Type extends TSchema]] ? TUncapitalizeDeferred<Type> : [
    Target,
    Parameters
] extends ['Uppercase', [infer Type extends TSchema]] ? TUppercaseDeferred<Type> : TCallConstruct<TRef<Target>, Parameters>);
type TDelimitedDecode<Input extends [unknown, unknown][], Result extends unknown[] = []> = (Input extends [infer Left extends [unknown, unknown], ...infer Right extends [unknown, unknown][]] ? TDelimitedDecode<Right, [...Result, Left[1]]> : Result);
type TDelimited<Input extends [unknown, unknown, unknown] | []> = (Input extends [infer Left extends unknown, infer Right extends [unknown, unknown][], infer _ extends unknown[]] ? [Left, ...TDelimitedDecode<Right>] : []);
type TGenericParameterExtendsEqualsMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends [infer Name extends string, 'extends', infer Extends extends TSchema, '=', infer Equals extends TSchema] ? TParameter$1<Name, Extends, Equals> : never);
type TGenericParameterExtendsMapping<Input extends [unknown, unknown, unknown]> = (Input extends [infer Name extends string, 'extends', infer Extends extends TSchema] ? TParameter$1<Name, Extends, Extends> : never);
type TGenericParameterEqualsMapping<Input extends [unknown, unknown, unknown]> = (Input extends [infer Name extends string, '=', infer Equals extends TSchema] ? TParameter$1<Name, TUnknown, Equals> : never);
type TGenericParameterIdentifierMapping<Input extends string, Result extends TSchema = TParameter$1<Input, TUnknown, TUnknown>> = Result;
type TGenericParameterMapping<Input extends unknown> = (Input);
type TGenericParameterListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TGenericParametersMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['<', infer Parameters extends TParameter$1[], '>'] ? Parameters : never);
type TGenericCallArgumentListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TGenericCallArgumentsMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['<', infer Arguments extends TSchema[], '>'] ? Arguments : never);
type TGenericCallMapping<Input extends [unknown, unknown], Result = Input extends [infer Ref extends string, infer Arguments extends TSchema[]] ? TIntrinsicOrCall<Ref, Arguments> : never> = Result;
type TOptionalSemiColonMapping<Input extends [unknown] | []> = null;
type TKeywordStringMapping<Input extends 'string'> = (TString$1);
type TKeywordNumberMapping<Input extends 'number'> = (TNumber$1);
type TKeywordBooleanMapping<Input extends 'boolean'> = (TBoolean);
type TKeywordUndefinedMapping<Input extends 'undefined'> = (TUndefined);
type TKeywordNullMapping<Input extends 'null'> = (TNull);
type TKeywordIntegerMapping<Input extends 'integer'> = (TInteger$1);
type TKeywordBigIntMapping<Input extends 'bigint'> = (TBigInt$1);
type TKeywordUnknownMapping<Input extends 'unknown'> = (TUnknown);
type TKeywordAnyMapping<Input extends 'any'> = (TAny);
type TKeywordObjectMapping<Input extends 'object'> = (TObject<{}>);
type TKeywordNeverMapping<Input extends 'never'> = (TNever);
type TKeywordSymbolMapping<Input extends 'symbol'> = (TSymbol);
type TKeywordVoidMapping<Input extends 'void'> = (TVoid);
type TKeywordThisMapping<Input extends 'this'> = (TThis);
type TLiteralBigIntMapping<Input extends string> = (Input extends `${infer Value extends bigint}` ? TLiteral<Value> : never);
type TLiteralBooleanMapping<Input extends 'true' | 'false'> = (Input extends 'true' ? TLiteral<true> : TLiteral<false>);
type TLiteralNumberMapping<Input extends string> = (Input extends `${infer Value extends number}` ? TLiteral<Value> : never);
type TLiteralStringMapping<Input extends string> = (Input extends TLiteralValue ? TLiteral<Input> : never);
type TTemplateInterpolateMapping<Input extends [unknown, unknown, unknown]> = Input extends ['${', infer Type extends TSchema, '}'] ? Type : never;
type TTemplateSpanMapping<Input extends string, Result extends TSchema = TLiteral<Input>> = Result;
type TTemplateBodyMapping<Input extends [unknown, unknown, unknown] | [unknown]> = (Input extends [infer Text extends TSchema, infer Type extends TSchema, infer Rest extends TSchema[]] ? [Text, Type, ...Rest] : Input extends [infer Text extends TSchema] ? [Text] : [
]);
type TTemplateLiteralTypesMapping<Input extends [unknown, unknown, unknown], Result extends TSchema = Input extends ['`', infer Types extends TSchema[], '`'] ? Types : []> = Result;
type TTemplateLiteralMapping<Input extends unknown> = (Input extends infer Types extends TSchema[] ? TTemplateLiteralDeferred<Types> : never);
type TDependentMapping<Input extends [unknown, unknown, unknown, unknown, unknown, unknown] | [unknown, unknown, unknown, unknown]> = (Input extends ['if', infer If extends TSchema, 'then', infer Then extends TSchema, 'else', infer Else extends TSchema] ? TDependent$1<If, Then, Else> : Input extends ['if', infer If extends TSchema, 'then', infer Then extends TSchema] ? TDependent$1<If, Then, TUnknown> : never);
type TKeyOfMapping<Input extends [unknown] | []> = (Input extends [unknown] ? true : false);
type TIndexArrayMappingReduce<Input extends unknown[], Result extends unknown[] = []> = (Input extends [infer Left extends unknown, ...infer Right extends unknown[]] ? Left extends ['[', infer Type extends TSchema, ']'] ? TIndexArrayMappingReduce<Right, [...Result, [Type]]> : TIndexArrayMappingReduce<Right, [...Result, []]> : Result);
type TIndexArrayMapping<Input extends ([unknown, unknown, unknown] | [unknown, unknown])[]> = (Input extends unknown[] ? TIndexArrayMappingReduce<Input> : []);
type TExtendsMapping<Input extends [unknown, unknown, unknown, unknown, unknown, unknown] | []> = (Input extends ['extends', infer Type extends TSchema, '?', infer True extends TSchema, ':', infer False extends TSchema] ? [Type, True, False] : []);
type TBaseMapping<Input extends [unknown, unknown, unknown] | unknown> = (Input extends ['(', infer Type extends TSchema, ')'] ? Type : Input extends infer Type extends TSchema ? Type : never);
type TWithMapping<Input extends [unknown, unknown] | []> = (Input extends ['with', infer WithObject extends Record<PropertyKey, unknown>] ? WithObject : []);
type TFactorIndexArray<Type extends TSchema, IndexArray extends unknown[]> = (IndexArray extends [infer Left extends TSchema[], ...infer Right extends unknown[]] ? (Left extends [infer Indexer extends TSchema] ? TFactorIndexArray<TIndexDeferred<Type, Indexer>, Right> : Left extends [] ? TFactorIndexArray<TArray<Type>, Right> : TNever) : Type);
type TFactorExtends<Type extends TSchema, Extends extends unknown[]> = (Extends extends [infer Right extends TSchema, infer True extends TSchema, infer False extends TSchema] ? TConditionalDeferred<Type, Right, True, False> : Type);
type TFactorWith<Type extends TSchema, With extends unknown> = (With extends Record<PropertyKey, unknown> ? TWithDeferred<Type, With> : Type);
type TFactorMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends [infer KeyOf extends boolean, infer Type extends TSchema, infer IndexArray extends unknown[], infer Extend extends unknown[], infer WithClause extends unknown] ? TFactorWith<KeyOf extends true ? TFactorExtends<TKeyOfDeferred<TFactorIndexArray<Type, IndexArray>>, Extend> : TFactorExtends<TFactorIndexArray<Type, IndexArray>, Extend>, WithClause> : never);
type TExprBinaryMapping<Left extends TSchema, Rest extends unknown[]> = (Rest extends [infer Operator extends unknown, infer Right extends TSchema, infer Next extends unknown[]] ? (TExprBinaryMapping<Right, Next> extends infer Schema extends TSchema ? (Operator extends '&' ? (Schema extends TIntersect<infer Types extends TSchema[]> ? TIntersect<[Left, ...Types]> : TIntersect<[Left, Schema]>) : Operator extends '|' ? (Schema extends TUnion<infer Types extends TSchema[]> ? TUnion<[Left, ...Types]> : TUnion<[Left, Schema]>) : never) : never) : Left);
type TExprTermTailMapping<Input extends [unknown, unknown, unknown] | []> = (Input);
type TExprTermMapping<Input extends [unknown, unknown]> = (Input extends [infer Left extends TSchema, infer Rest extends unknown[]] ? TExprBinaryMapping<Left, Rest> : []);
type TExprTailMapping<Input extends [unknown, unknown, unknown] | []> = (Input);
type TExprMapping<Input extends [unknown, unknown]> = (Input extends [infer Left extends TSchema, infer Rest extends unknown[]] ? TExprBinaryMapping<Left, Rest> : []);
type TExprReadonlyMapping<Input extends [unknown, unknown]> = (Input extends ['readonly', infer Type extends TSchema] ? TAddImmutableDeferred<Type> : never);
type TExprPipeMapping<Input extends [unknown, unknown]> = (Input extends ['|', infer Type extends TSchema] ? Type : never);
type TGenericTypeMapping<Input extends [unknown, unknown, unknown]> = (Input extends [infer Arguments extends TParameter$1[], '=', infer Type extends TSchema] ? TGeneric<Arguments, Type> : never);
type TInferTypeMapping<Input extends [unknown, unknown, unknown, unknown] | [unknown, unknown]> = (Input extends ['infer', infer Name extends string, 'extends', infer Type extends TSchema] ? TInfer<Name, Type> : Input extends ['infer', infer Name extends string] ? TInfer<Name, TUnknown> : never);
type TTypeMapping<Input extends unknown> = (Input);
type TPropertyKeyNumberMapping<Input extends string> = (`${Input}`);
type TPropertyKeyIdentMapping<Input extends string> = (Input);
type TPropertyKeyQuotedMapping<Input extends string> = (Input);
type TPropertyKeyIndexMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends ['[', string, ':', TInteger$1, ']'] ? TIntegerKey : Input extends ['[', string, ':', TNumber$1, ']'] ? TNumberKey : Input extends ['[', string, ':', TString$1, ']'] ? TStringKey : Input extends ['[', string, ':', TSymbol, ']'] ? TStringKey : never);
type TPropertyKeyMapping<Input extends unknown> = (Input);
type TReadonlyMapping<Input extends [unknown] | []> = (Input extends [unknown] ? true : false);
type TOptionalMapping<Input extends [unknown] | []> = (Input extends [unknown] ? true : false);
type TPropertyMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends [infer IsReadonly extends boolean, infer Key extends string, infer IsOptional extends boolean, string, infer Type extends TSchema] ? {
    [_ in Key]: ([
        IsReadonly,
        IsOptional
    ] extends [true, true] ? TAddReadonlyDeferred<TAddOptionalDeferred<Type>> : [
        IsReadonly,
        IsOptional
    ] extends [true, false] ? TAddReadonlyDeferred<Type> : [
        IsReadonly,
        IsOptional
    ] extends [false, true] ? TAddOptionalDeferred<Type> : Type);
} : never);
type TPropertyDelimiterMapping<Input extends [unknown, unknown] | [unknown]> = (Input);
type TPropertyListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TPropertiesReduce<PropertiesList extends TProperties[], Result extends [properties: TProperties, patternProperties: TProperties] = [{}, {}]> = (PropertiesList extends [infer Left extends TProperties, ...infer Right extends TProperties[]] ? (Left extends {
    [_ in TIntegerKey]: TSchema;
} ? TPropertiesReduce<Right, [Result[0], TAssign<Result[1], Left>]> : Left extends {
    [_ in TNumberKey]: TSchema;
} ? TPropertiesReduce<Right, [Result[0], TAssign<Result[1], Left>]> : Left extends {
    [_ in TStringKey]: TSchema;
} ? TPropertiesReduce<Right, [Result[0], TAssign<Result[1], Left>]> : TPropertiesReduce<Right, [TAssign<Result[0], Left>, Result[1]]>) : {
    [Key in keyof Result]: Result[Key];
});
type TPropertiesMapping<Input extends [unknown, unknown, unknown], Result extends [TProperties, TProperties] = Input extends ['{', infer PropertyList extends TProperties[], '}'] ? TPropertiesReduce<PropertyList> : [{}, {}]> = Result;
type T_Object_Mapping<Input extends unknown> = (Input extends [infer Properties extends TProperties, infer _PatternProperties extends TProperties] ? TObject<Properties> : never);
type TElementNamedMapping<Input extends [unknown, unknown, unknown, unknown, unknown] | [unknown, unknown, unknown, unknown] | [unknown, unknown, unknown]> = (Input extends [string, '?', ':', 'readonly', infer Type extends TSchema] ? TAddReadonlyDeferred<TAddOptionalDeferred<Type>> : Input extends [string, /**/ ':', 'readonly', infer Type extends TSchema] ? TAddReadonlyDeferred<Type> : Input extends [string, '?', ':', /*      */ infer Type extends TSchema] ? TAddOptionalDeferred<Type> : Input extends [string, /**/ ':', /*      */ infer Type extends TSchema] ? Type : never);
type TElementBaseMapping<Input extends unknown | [unknown, unknown, unknown]> = (Input extends [infer IsReadonly extends boolean, infer Type extends TSchema, infer IsOptional extends boolean] ? ([
    IsReadonly,
    IsOptional
] extends [true, true] ? TAddReadonlyDeferred<TAddOptionalDeferred<Type>> : [
    IsReadonly,
    IsOptional
] extends [true, false] ? TAddReadonlyDeferred<Type> : [
    IsReadonly,
    IsOptional
] extends [false, true] ? TAddOptionalDeferred<Type> : Type) : Input);
type TElementMapping<Input extends [unknown, unknown] | [unknown]> = (Input extends ['...', infer Type extends TSchema] ? TRest<Type> : Input extends [infer Type extends TSchema] ? Type : never);
type TElementListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type T_Tuple_Mapping<Input extends [unknown, unknown, unknown]> = (Input extends ['[', infer Types extends TSchema[], ']'] ? TTuple<Types> : never);
type TParameterReadonlyOptionalMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends [string, '?', ':', 'readonly', infer Type extends TSchema] ? TAddReadonlyDeferred<TAddOptionalDeferred<Type>> : never);
type TParameterReadonlyMapping<Input extends [unknown, unknown, unknown, unknown]> = (Input extends [string, ':', 'readonly', infer Type extends TSchema] ? TAddReadonlyDeferred<Type> : never);
type TParameterOptionalMapping<Input extends [unknown, unknown, unknown, unknown]> = (Input extends [string, '?', ':', infer Type extends TSchema] ? TAddOptionalDeferred<Type> : never);
type TParameterTypeMapping<Input extends [unknown, unknown, unknown]> = (Input extends [string, ':', infer Type extends TSchema] ? Type : never);
type TParameterBaseMapping<Input extends unknown> = (Input);
type TParameterMapping<Input extends [unknown, unknown] | [unknown]> = (Input extends ['...', infer Type extends TSchema] ? TRest<Type> : Input extends [infer Type extends TSchema] ? Type : never);
type TParameterListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type T_Function_Mapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends ['(', infer ParameterList extends TSchema[], ')', '=>', infer ReturnType extends TSchema] ? TFunction<ParameterList, ReturnType> : never);
type T_Constructor_Mapping<Input extends [unknown, unknown, unknown, unknown, unknown, unknown]> = (Input extends ['new', '(', infer ParameterList extends TSchema[], ')', '=>', infer InstanceType extends TSchema] ? TConstructor<ParameterList, InstanceType> : never);
type TModifierOperation = 'add' | 'remove' | 'none';
type TApplyReadonly<Readonly extends TModifierOperation, Type extends TSchema> = (Readonly extends 'remove' ? TRemoveReadonlyDeferred<Type> : Readonly extends 'add' ? TAddReadonlyDeferred<Type> : Type);
type TMappedReadonlyMapping<Input extends [unknown, unknown] | [unknown] | []> = (Input extends ['-', 'readonly'] ? 'remove' : Input extends ['+', 'readonly'] ? 'add' : Input extends ['readonly'] ? 'add' : 'none');
type TApplyOptional<Optional extends TModifierOperation, Type extends TSchema> = (Optional extends 'remove' ? TRemoveOptionalDeferred<Type> : Optional extends 'add' ? TAddOptionalDeferred<Type> : Type);
type TMappedOptionalMapping<Input extends [unknown, unknown] | [unknown] | []> = (Input extends ['-', '?'] ? 'remove' : Input extends ['+', '?'] ? 'add' : Input extends ['?'] ? 'add' : 'none');
type TMappedAsMapping<Input extends [unknown, unknown] | []> = (Input extends ['as', infer Type extends TSchema] ? [Type] : []);
type T_Mapped_Mapping<Input extends [unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown]> = (Input extends ['{', infer Readonly extends TModifierOperation, '[', infer Key extends string, 'in', infer Type extends TSchema, infer As extends TSchema[], ']', infer Optional extends TModifierOperation, ':', infer Property extends TSchema, null, '}'] ? (As extends [infer As extends TSchema] ? TMappedDeferred<TIdentifier<Key>, Type, As, TApplyReadonly<Readonly, TApplyOptional<Optional, Property>>> : TMappedDeferred<TIdentifier<Key>, Type, TRef<Key>, TApplyReadonly<Readonly, TApplyOptional<Optional, Property>>>) : never);
type TReferenceMapping<Input extends string, Result extends TSchema = TRef<Input>> = Result;
type TWithBigIntMapping<Input extends string> = (Input extends `${infer Value extends bigint}` ? Value : never);
type TWithNumberMapping<Input extends string> = (Input extends `${infer Value extends number}` ? Value : never);
type TWithBooleanMapping<Input extends 'true' | 'false'> = (Input extends 'true' ? true : false);
type TWithStringMapping<Input extends string> = (Input);
type TWithNullMapping<Input extends 'null'> = (null);
type TWithUndefinedMapping<Input extends 'undefined'> = undefined;
type TWithPropertyMapping<Input extends [unknown, unknown, unknown]> = (Input extends [infer Key extends string, ':', infer Value extends unknown] ? {
    [_ in Key]: Value;
} : never);
type TWithPropertyListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TWithObjectMappingReduce<PropertyList extends Record<PropertyKey, unknown>[], Result extends Record<PropertyKey, unknown> = {}> = (PropertyList extends [infer Left extends Record<PropertyKey, unknown>, ...infer Right extends Record<PropertyKey, unknown>[]] ? TWithObjectMappingReduce<Right, TAssign<Result, Left>> : {
    [Key in keyof Result]: Result[Key];
});
type TWithObjectMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['{', infer PropertyList extends Record<PropertyKey, unknown>[], '}'] ? TWithObjectMappingReduce<PropertyList> : {});
type TWithElementListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TWithArrayMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['[', infer Elements extends unknown[], ']'] ? Elements : never);
type TWithValueMapping<Input extends unknown> = (Input);
type TPatternBigIntMapping<Input extends '-?(?:0|[1-9][0-9]*)n'> = (TBigInt$1);
type TPatternStringMapping<Input extends '.*'> = (TString$1);
type TPatternNumberMapping<Input extends '-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?'> = (TNumber$1);
type TPatternIntegerMapping<Input extends '-?(?:0|[1-9][0-9]*)'> = (TInteger$1);
type TPatternNeverMapping<Input extends '(?!)'> = (TNever);
type TPatternTextMapping<Input extends string, Result extends TSchema = TLiteral<Input>> = Result;
type TPatternBaseMapping<Input extends unknown> = (Input);
type TPatternGroupMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['(', infer Body extends TSchema[], ')'] ? TUnion<Body> : never);
type TPatternUnionMapping<Input extends [unknown, unknown, unknown] | [unknown] | []> = (Input extends [infer Term extends TSchema[], '|', infer Union extends TSchema[]] ? [...Term, ...Union] : Input extends [infer Term extends TSchema[]] ? [...Term] : [
]);
type TPatternTermMapping<Input extends [unknown, unknown]> = (Input extends [infer Left extends TSchema, infer Right extends TSchema[]] ? [Left, ...Right] : never);
type TPatternBodyMapping<Input extends unknown> = (Input);
type TPatternMapping<Input extends [unknown, unknown, unknown]> = (Input extends ['^', infer Body extends TSchema[], '$'] ? Body : never);
type TInterfaceDeclarationHeritageListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TInterfaceDeclarationHeritageMapping<Input extends [unknown, unknown] | []> = (Input extends ['extends', infer Heritage extends TSchema[]] ? Heritage : []);
type TInterfaceDeclarationGenericMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends ['interface', infer Name extends string, infer Parameters extends TParameter$1[], infer Heritage extends TSchema[], infer Properties extends [TProperties, TProperties]] ? {
    [_ in Name]: TGeneric<Parameters, TInterfaceDeferred<Heritage, Properties[0]>>;
} : never);
type TInterfaceDeclarationMapping<Input extends [unknown, unknown, unknown, unknown]> = (Input extends ['interface', infer Name extends string, infer Heritage extends TSchema[], infer Properties extends [TProperties, TProperties]] ? {
    [_ in Name]: TInterfaceDeferred<Heritage, Properties[0]>;
} : never);
type TTypeAliasDeclarationGenericMapping<Input extends [unknown, unknown, unknown, unknown, unknown]> = (Input extends ['type', infer Name extends string, infer Parameters extends TParameter$1[], '=', infer Type extends TSchema] ? {
    [_ in Name]: TGeneric<Parameters, Type>;
} : never);
type TTypeAliasDeclarationMapping<Input extends [unknown, unknown, unknown, unknown]> = (Input extends ['type', infer Name extends string, '=', infer Type extends TSchema] ? {
    [_ in Name]: Type;
} : never);
type TExportKeywordMapping<Input extends [unknown] | []> = (null);
type TModuleDeclarationDelimiterMapping<Input extends [unknown, unknown] | [unknown]> = (Input);
type TModuleDeclarationListMapping<Input extends [unknown, unknown, unknown] | []> = (TDelimited<Input>);
type TModuleDeclarationMapping<Input extends [unknown, unknown, unknown]> = (Input extends [null, infer ModuleDeclaration extends TProperties, null] ? ModuleDeclaration : never);
type TModuleMapping<Input extends [unknown, unknown]> = (Input extends [infer ModuleDeclaration extends TProperties, infer ModuleDeclarationList extends TProperties[]] ? TModuleDeferred<TAssign<ModuleDeclaration, TPropertiesReduce<ModuleDeclarationList>[0]>> : never);
type TScriptMapping<Input extends unknown> = (Input);

type TTakeVariant<Variant extends string, Input extends string> = (Input extends `${Variant}${infer Rest extends string}` ? [Variant, Rest] : []);
/** Takes one of the given variants or fail */
type TTake<Variants extends string[], Input extends string> = (Variants extends [infer ValueLeft extends string, ...infer ValueRight extends string[]] ? TTakeVariant<ValueLeft, Input> extends [infer Take extends string, infer Rest extends string] ? [Take, Rest] : TTake<ValueRight, Input> : []);

type TAlpha = [
    'a',
    'b',
    'c',
    'd',
    'e',
    'f',
    'g',
    'h',
    'i',
    'j',
    'k',
    'l',
    'm',
    'n',
    'o',
    'p',
    'q',
    'r',
    's',
    't',
    'u',
    'v',
    'w',
    'x',
    'y',
    'z',
    'A',
    'B',
    'C',
    'D',
    'E',
    'F',
    'G',
    'H',
    'I',
    'J',
    'K',
    'L',
    'M',
    'N',
    'O',
    'P',
    'Q',
    'R',
    'S',
    'T',
    'U',
    'V',
    'W',
    'X',
    'Y',
    'Z'
];
type TZero = typeof Zero;
type TNonZero = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
type TDigit = [TZero, ...TNonZero];
declare const Zero = "0";
declare const WhiteSpace = " ";
declare const NewLine = "\n";
declare const TabSpace = "\t";
declare const UnderScore = "_";
declare const Dot = ".";
declare const DollarSign = "$";
declare const Hyphen = "-";
type TWhiteSpace = typeof WhiteSpace;
type TNewLine = typeof NewLine;
type TTabSpace = typeof TabSpace;
type TUnderScore = typeof UnderScore;
type TDot = typeof Dot;
type TDollarSign = typeof DollarSign;
type THyphen = typeof Hyphen;

type LineComment = typeof LineComment;
declare const LineComment = "//";
type OpenComment = typeof OpenComment;
declare const OpenComment = "/*";
type CloseComment = typeof CloseComment;
declare const CloseComment = "*/";
type TDiscardMultiLineComment<Input extends string> = (Input extends `${string}${CloseComment}${infer Rest extends string}` ? Rest : '');
type TDiscardLineComment<Input extends string> = (Input extends `${string}${TNewLine}${infer Rest extends string}` ? TTrimWhitespace<`${TNewLine}${Rest}`> : '');
type W4 = `${W3}${W3}`;
type W3 = `${W2}${W2}`;
type W2 = `${W1}${W1}`;
type W1 = `${W0}${W0}`;
type W0 = ` `;
type TTrimWhitespace<Input extends string> = (Input extends `${OpenComment}${infer Rest extends string}` ? TTrimWhitespace<TDiscardMultiLineComment<Rest>> : Input extends `${LineComment}${infer Rest extends string}` ? TTrimWhitespace<TDiscardLineComment<Rest>> : Input extends `${W4}${infer Rest extends string}` ? TTrimWhitespace<Rest> : Input extends `${W3}${infer Rest extends string}` ? TTrimWhitespace<Rest> : Input extends `${W1}${infer Rest extends string}` ? TTrimWhitespace<Rest> : Input extends `${W0}${infer Rest extends string}` ? TTrimWhitespace<Rest> : Input);
type TTrim<Input extends string> = (Input extends `${OpenComment}${infer Rest extends string}` ? TTrim<TDiscardMultiLineComment<Rest>> : Input extends `${LineComment}${infer Rest extends string}` ? TTrim<TDiscardLineComment<Rest>> : Input extends `${TNewLine}${infer Rest extends string}` ? TTrim<Rest> : Input extends `${TTabSpace}${infer Rest extends string}` ? TTrim<Rest> : Input extends `${W4}${infer Rest extends string}` ? TTrim<Rest> : Input extends `${W3}${infer Rest extends string}` ? TTrim<Rest> : Input extends `${W1}${infer Rest extends string}` ? TTrim<Rest> : Input extends `${W0}${infer Rest extends string}` ? TTrim<Rest> : Input);

/** Matches the given Value or empty string if no match. This function never fails */
type TOptional$2<Value extends string, Input extends string> = (TTake<[Value], Input> extends [infer Optional extends string, infer Rest extends string] ? [Optional, Rest] : ['', Input]);

type TIsDiscard<Discard extends string[], Input extends string> = (Discard extends [infer Left extends string, ...infer Right extends string[]] ? Input extends Left ? true : TIsDiscard<Right, Input> : false);
/** Takes characters from the Input until no-match. The Discard set is used to omit characters from the match */
type TMany<Allowed extends string[], Discard extends string[], Input extends string, Result extends string = ''> = (TTake<Allowed, Input> extends [infer Char extends string, infer Rest extends string] ? TIsDiscard<Discard, Char> extends true ? TMany<Allowed, Discard, Rest, Result> : TMany<Allowed, Discard, Rest, `${Result}${Char}`> : [Result, Input]);

type TTakeNonZero<Input extends string> = (TTake<TNonZero, Input>);
type TAllowedDigits$1 = [...TDigit, TUnderScore];
type TTakeDigits<Input extends string> = (TMany<TAllowedDigits$1, [TUnderScore], Input>);
type TTakeUnsignedInteger<Input extends string> = (TTake<[TZero], Input> extends [infer Zero extends string, infer ZeroRest extends string] ? [Zero, ZeroRest] : TTakeNonZero<Input> extends [infer NonZero extends string, infer NonZeroRest extends string] ? TTakeDigits<NonZeroRest> extends [infer Digits extends string, infer DigitsRest extends string] ? [`${NonZero}${Digits}`, DigitsRest] : [] : []);
/** Matches if next is a UnsignedInteger */
type TUnsignedInteger<Input extends string> = (TTakeUnsignedInteger<TTrim<Input>>);

type TTakeSign$1<Input extends string> = (TOptional$2<THyphen, Input>);
type TTakeSignedInteger<Input extends string> = (TTakeSign$1<Input> extends [infer Sign extends string, infer SignRest extends string] ? TUnsignedInteger<SignRest> extends [infer UnsignedInteger extends string, infer UnsignedIntegerRest extends string] ? [`${Sign}${UnsignedInteger}`, UnsignedIntegerRest] : [] : []);
/** Matches if next is a signed or unsigned Integer */
type TInteger<Input extends string> = (TTakeSignedInteger<TTrim<Input>>);

type TTakeBigInt<Input extends string> = (TInteger<Input> extends [infer Integer extends string, infer IntegerRest extends string] ? TTake<['n'], IntegerRest> extends [infer _N extends string, infer NRest extends string] ? [`${Integer}`, NRest] : [] : []);
/** Matches if next is a Integer literal with trailing 'n'. Trailing 'n' is omitted in result. */
type TBigInt<Input extends string> = (TTakeBigInt<Input>);

type TTakeConst<Const extends string, Input extends string> = (TTake<[Const], Input>);
/** Matches if next is the given Const value */
type TConst<Const extends string, Input extends string> = (Const extends '' ? ['', Input] : Const extends `${infer First extends string}${string}` ? (First extends TNewLine ? TTakeConst<Const, TTrimWhitespace<Input>> : First extends TWhiteSpace ? TTakeConst<Const, Input> : TTakeConst<Const, TTrim<Input>>) : never);

type TInitial = [...TAlpha, TUnderScore, TDollarSign];
type TTakeInitial$1<Input extends string> = (TTake<TInitial, Input>);
type TRemaining = [...TInitial, ...TDigit];
type TTakeRemaining<Input extends string, Result extends string = ''> = (TTake<TRemaining, Input> extends [infer Remaining extends string, infer RemainingRest extends string] ? TTakeRemaining<RemainingRest, `${Result}${Remaining}`> : [Result, Input]);
type TTakeIdent<Input extends string> = (TTakeInitial$1<Input> extends [infer Initial extends string, infer InitialRest extends string] ? TTakeRemaining<InitialRest> extends [infer Remaining extends string, infer RemainingRest extends string] ? [`${Initial}${Remaining}`, RemainingRest] : [] : []);
/** Matches if next is an Ident */
type TIdent<Input extends string> = (TTakeIdent<TTrim<Input>>);

type TAllowedDigits = [...TDigit, TUnderScore];
type TIsLeadingDot<Input extends string> = (TTake<[TDot], Input> extends [string, string] ? true : false);
type TTakeFractional<Input extends string> = (TMany<TAllowedDigits, [TUnderScore], Input> extends [infer Digits extends string, infer DigitsRest extends string] ? Digits extends '' ? [] : [Digits, DigitsRest] : []);
type TLeadingDot<Input extends string> = (TTake<[TDot], Input> extends [infer Dot extends string, infer DotRest extends string] ? TTakeFractional<DotRest> extends [infer Fractional extends string, infer FractionalRest extends string] ? [`0${Dot}${Fractional}`, FractionalRest] : [] : []);
type TLeadingInteger<Input extends string> = (TUnsignedInteger<Input> extends [infer Integer extends string, infer IntegerRest extends string] ? TTake<[TDot], IntegerRest> extends [infer Dot extends string, infer DotRest extends string] ? TTakeFractional<DotRest> extends [infer Fractional extends string, infer FractionalRest extends string] ? [`${Integer}${Dot}${Fractional}`, FractionalRest] : [`${Integer}`, DotRest] : [`${Integer}`, IntegerRest] : []);
type TTakeUnsignedNumber<Input extends string> = (TIsLeadingDot<Input> extends true ? TLeadingDot<Input> : TLeadingInteger<Input>);
/** Matches if next is a UnsignedNumber */
type TUnsignedNumber<Input extends string> = (TTakeUnsignedNumber<TTrim<Input>>);

type TTakeSign<Input extends string> = (TOptional$2<THyphen, Input>);
type TTakeSignedNumber<Input extends string> = (TTakeSign<Input> extends [infer Sign extends string, infer SignRest extends string] ? TUnsignedNumber<SignRest> extends [infer UnsignedInteger extends string, infer UnsignedIntegerRest extends string] ? [`${Sign}${UnsignedInteger}`, UnsignedIntegerRest] : [] : []);
/** Matches if next is a signed or unsigned Number */
type TNumber<Input extends string> = (TTakeSignedNumber<TTrim<Input>>);

type TTakeOne<Input extends string> = (Input extends `${infer Left extends string}${infer Right extends string}` ? [Left, Right] : []);
type TIsInputMatchSentinal<End extends string[], Input extends string> = (End extends [infer Left extends string, ...infer Right extends string[]] ? Input extends `${Left}${string}` ? true : TIsInputMatchSentinal<Right, Input> : false);
/** Match Input until but not including End. No match if End not found. */
type TUntil<End extends string[], Input extends string, Result extends string = ''> = (TTakeOne<Input> extends [infer One extends string, infer Rest extends string] ? TIsInputMatchSentinal<End, Input> extends true ? [Result, Input] : TUntil<End, Rest, `${Result}${One}`> : []);

type TMultiLine<Start extends string, End extends string, Input extends string> = (TTake<[Start], Input> extends [infer _, infer Rest extends string] ? TUntil<[End], Rest> extends [infer Until extends string, infer UntilRest extends string] ? TTake<[End], UntilRest> extends [infer _ extends string, infer Rest extends string] ? [`${Until}`, Rest] : [] : [] : []);
type TSingleLine<Start extends string, End extends string, Input extends string> = (TTake<[Start], Input> extends [infer _ extends string, infer Rest extends string] ? TUntil<[TNewLine, End], Rest> extends [infer Until extends string, infer UntilRest extends string] ? TTake<[End], UntilRest> extends [infer _ extends string, infer EndRest extends string] ? [`${Until}`, EndRest] : [] : [] : []);
/** Matches from Start and End capturing everything in-between. Start and End are consumed. */
type TSpan<Start extends string, End extends string, MultiLine extends boolean, Input extends string> = (MultiLine extends true ? TMultiLine<Start, End, TTrim<Input>> : TSingleLine<Start, End, TTrim<Input>>);

type TTakeInitial<Quotes extends string[], Input extends string> = (TTake<Quotes, Input>);
type TTakeSpan<Quote extends string, Input extends string> = (TSpan<Quote, Quote, false, Input>);
type TTakeString<Quotes extends string[], Input extends string> = (TTakeInitial<Quotes, Input> extends [infer Initial extends string, infer InitialRest extends string] ? TTakeSpan<Initial, `${Initial}${InitialRest}`> : []);
/** Matches a literal String with the given quotes */
type TString<Quotes extends string[], Input extends string> = (TTakeString<Quotes, TTrim<Input>>);

/** Match Input until but not including End. No match if End not found or match is zero-length. */
type TUntil_1<End extends string[], Input extends string> = (TUntil<End, Input> extends [infer Until extends string, infer UntilRest extends string] ? Until extends '' ? [] : [Until, UntilRest] : []);

type TGenericParameterExtendsEquals<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'extends', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? (TConst<'=', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TGenericParameterExtendsEqualsMapping<_0>, Input] : [];
type TGenericParameterExtends<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'extends', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TGenericParameterExtendsMapping<_0>, Input] : [];
type TGenericParameterEquals<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'=', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TGenericParameterEqualsMapping<_0>, Input] : [];
type TGenericParameterIdentifier<Input extends string> = TIdent<Input> extends [infer _0 extends string, infer Input extends string] ? [TGenericParameterIdentifierMapping<_0>, Input] : [];
type TGenericParameter<Input extends string> = (TGenericParameterExtendsEquals<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TGenericParameterExtends<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TGenericParameterEquals<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TGenericParameterIdentifier<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TGenericParameterMapping<_0>, Input] : [];
type TGenericParameterList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TGenericParameter<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TGenericParameterList_0<Input, [...Result, _0]> : [Result, Input];
type TGenericParameterList<Input extends string> = ((TGenericParameter<Input> extends [infer _0, infer Input extends string] ? (TGenericParameterList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TGenericParameterListMapping<_0>, Input] : [];
type TGenericParameters<Input extends string> = (TConst<'<', Input> extends [infer _0, infer Input extends string] ? (TGenericParameterList<Input> extends [infer _1, infer Input extends string] ? (TConst<'>', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TGenericParametersMapping<_0>, Input] : [];
type TGenericCallArgumentList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TGenericCallArgumentList_0<Input, [...Result, _0]> : [Result, Input];
type TGenericCallArgumentList<Input extends string> = ((TType<Input> extends [infer _0, infer Input extends string] ? (TGenericCallArgumentList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TGenericCallArgumentListMapping<_0>, Input] : [];
type TGenericCallArguments<Input extends string> = (TConst<'<', Input> extends [infer _0, infer Input extends string] ? (TGenericCallArgumentList<Input> extends [infer _1, infer Input extends string] ? (TConst<'>', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TGenericCallArgumentsMapping<_0>, Input] : [];
type TGenericCall<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TGenericCallArguments<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TGenericCallMapping<_0>, Input] : [];
type TOptionalSemiColon<Input extends string> = ((TConst<';', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown] | [], infer Input extends string] ? [TOptionalSemiColonMapping<_0>, Input] : [];
type TKeywordString<Input extends string> = TConst<'string', Input> extends [infer _0 extends 'string', infer Input extends string] ? [TKeywordStringMapping<_0>, Input] : [];
type TKeywordNumber<Input extends string> = TConst<'number', Input> extends [infer _0 extends 'number', infer Input extends string] ? [TKeywordNumberMapping<_0>, Input] : [];
type TKeywordBoolean<Input extends string> = TConst<'boolean', Input> extends [infer _0 extends 'boolean', infer Input extends string] ? [TKeywordBooleanMapping<_0>, Input] : [];
type TKeywordUndefined<Input extends string> = TConst<'undefined', Input> extends [infer _0 extends 'undefined', infer Input extends string] ? [TKeywordUndefinedMapping<_0>, Input] : [];
type TKeywordNull<Input extends string> = TConst<'null', Input> extends [infer _0 extends 'null', infer Input extends string] ? [TKeywordNullMapping<_0>, Input] : [];
type TKeywordInteger<Input extends string> = TConst<'integer', Input> extends [infer _0 extends 'integer', infer Input extends string] ? [TKeywordIntegerMapping<_0>, Input] : [];
type TKeywordBigInt<Input extends string> = TConst<'bigint', Input> extends [infer _0 extends 'bigint', infer Input extends string] ? [TKeywordBigIntMapping<_0>, Input] : [];
type TKeywordUnknown<Input extends string> = TConst<'unknown', Input> extends [infer _0 extends 'unknown', infer Input extends string] ? [TKeywordUnknownMapping<_0>, Input] : [];
type TKeywordAny<Input extends string> = TConst<'any', Input> extends [infer _0 extends 'any', infer Input extends string] ? [TKeywordAnyMapping<_0>, Input] : [];
type TKeywordObject<Input extends string> = TConst<'object', Input> extends [infer _0 extends 'object', infer Input extends string] ? [TKeywordObjectMapping<_0>, Input] : [];
type TKeywordNever<Input extends string> = TConst<'never', Input> extends [infer _0 extends 'never', infer Input extends string] ? [TKeywordNeverMapping<_0>, Input] : [];
type TKeywordSymbol<Input extends string> = TConst<'symbol', Input> extends [infer _0 extends 'symbol', infer Input extends string] ? [TKeywordSymbolMapping<_0>, Input] : [];
type TKeywordVoid<Input extends string> = TConst<'void', Input> extends [infer _0 extends 'void', infer Input extends string] ? [TKeywordVoidMapping<_0>, Input] : [];
type TKeywordThis<Input extends string> = TConst<'this', Input> extends [infer _0 extends 'this', infer Input extends string] ? [TKeywordThisMapping<_0>, Input] : [];
type TTemplateInterpolate<Input extends string> = (TConst<'${', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<'}', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TTemplateInterpolateMapping<_0>, Input] : [];
type TTemplateSpan<Input extends string> = TUntil<['${', '`'], Input> extends [infer _0 extends string, infer Input extends string] ? [TTemplateSpanMapping<_0>, Input] : [];
type TTemplateBody<Input extends string> = ((TTemplateSpan<Input> extends [infer _0, infer Input extends string] ? (TTemplateInterpolate<Input> extends [infer _1, infer Input extends string] ? (TTemplateBody<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TTemplateSpan<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TTemplateSpan<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [unknown], infer Input extends string] ? [TTemplateBodyMapping<_0>, Input] : [];
type TTemplateLiteralTypes<Input extends string> = (TConst<'`', Input> extends [infer _0, infer Input extends string] ? (TTemplateBody<Input> extends [infer _1, infer Input extends string] ? (TConst<'`', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TTemplateLiteralTypesMapping<_0>, Input] : [];
type TTemplateLiteral$1<Input extends string> = TTemplateLiteralTypes<Input> extends [infer _0 extends unknown, infer Input extends string] ? [TTemplateLiteralMapping<_0>, Input] : [];
type TDependent<Input extends string> = ((TConst<'if', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<'then', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? (TConst<'else', Input> extends [infer _4, infer Input extends string] ? (TType<Input> extends [infer _5, infer Input extends string] ? [[_0, _1, _2, _3, _4, _5], Input] : []) : []) : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'if', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<'then', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown, unknown] | [unknown, unknown, unknown, unknown], infer Input extends string] ? [TDependentMapping<_0>, Input] : [];
type TLiteralBigInt<Input extends string> = TBigInt<Input> extends [infer _0 extends string, infer Input extends string] ? [TLiteralBigIntMapping<_0>, Input] : [];
type TLiteralBoolean<Input extends string> = (TConst<'true', Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TConst<'false', Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends 'true' | 'false', infer Input extends string] ? [TLiteralBooleanMapping<_0>, Input] : [];
type TLiteralNumber<Input extends string> = TNumber<Input> extends [infer _0 extends string, infer Input extends string] ? [TLiteralNumberMapping<_0>, Input] : [];
type TLiteralString<Input extends string> = TString<['\'', '\"'], Input> extends [infer _0 extends string, infer Input extends string] ? [TLiteralStringMapping<_0>, Input] : [];
type TKeyOf$1<Input extends string> = ((TConst<'keyof', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown] | [], infer Input extends string] ? [TKeyOfMapping<_0>, Input] : [];
type TIndexArray_0<Input extends string, Result extends unknown[] = []> = ((TConst<'[', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<']', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'[', Input> extends [infer _0, infer Input extends string] ? (TConst<']', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0, infer Input extends string] ? TIndexArray_0<Input, [...Result, _0]> : [Result, Input];
type TIndexArray<Input extends string> = TIndexArray_0<Input> extends [infer _0 extends ([unknown, unknown, unknown] | [unknown, unknown])[], infer Input extends string] ? [TIndexArrayMapping<_0>, Input] : [];
type TExtends$1<Input extends string> = ((TConst<'extends', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<'?', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? (TConst<':', Input> extends [infer _4, infer Input extends string] ? (TType<Input> extends [infer _5, infer Input extends string] ? [[_0, _1, _2, _3, _4, _5], Input] : []) : []) : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown, unknown] | [], infer Input extends string] ? [TExtendsMapping<_0>, Input] : [];
type TBase<Input extends string> = ((TConst<'(', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TConst<')', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordString<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordBoolean<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordUndefined<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordNull<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordInteger<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordBigInt<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordUnknown<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordAny<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordObject<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordNever<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordSymbol<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordVoid<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordThis<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TLiteralBigInt<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TLiteralBoolean<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TLiteralNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TLiteralString<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TTemplateLiteral$1<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TDependent<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : T_Object_<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : T_Tuple_<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : T_Constructor_<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : T_Function_<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : T_Mapped_<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TGenericCall<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TReference<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | unknown, infer Input extends string] ? [TBaseMapping<_0>, Input] : [];
type TWith$1<Input extends string> = ((TConst<'with', Input> extends [infer _0, infer Input extends string] ? (TWithObject<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [], infer Input extends string] ? [TWithMapping<_0>, Input] : [];
type TFactor<Input extends string> = (TKeyOf$1<Input> extends [infer _0, infer Input extends string] ? (TBase<Input> extends [infer _1, infer Input extends string] ? (TIndexArray<Input> extends [infer _2, infer Input extends string] ? (TExtends$1<Input> extends [infer _3, infer Input extends string] ? (TWith$1<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TFactorMapping<_0>, Input] : [];
type TExprTermTail<Input extends string> = ((TConst<'&', Input> extends [infer _0, infer Input extends string] ? (TFactor<Input> extends [infer _1, infer Input extends string] ? (TExprTermTail<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TExprTermTailMapping<_0>, Input] : [];
type TExprTerm<Input extends string> = (TFactor<Input> extends [infer _0, infer Input extends string] ? (TExprTermTail<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TExprTermMapping<_0>, Input] : [];
type TExprTail<Input extends string> = ((TConst<'|', Input> extends [infer _0, infer Input extends string] ? (TExprTerm<Input> extends [infer _1, infer Input extends string] ? (TExprTail<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TExprTailMapping<_0>, Input] : [];
type TExpr<Input extends string> = (TExprTerm<Input> extends [infer _0, infer Input extends string] ? (TExprTail<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TExprMapping<_0>, Input] : [];
type TExprReadonly<Input extends string> = (TConst<'readonly', Input> extends [infer _0, infer Input extends string] ? (TExpr<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TExprReadonlyMapping<_0>, Input] : [];
type TExprPipe<Input extends string> = (TConst<'|', Input> extends [infer _0, infer Input extends string] ? (TExpr<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TExprPipeMapping<_0>, Input] : [];
type TGenericType<Input extends string> = (TGenericParameters<Input> extends [infer _0, infer Input extends string] ? (TConst<'=', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TGenericTypeMapping<_0>, Input] : [];
type TInferType<Input extends string> = ((TConst<'infer', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TConst<'extends', Input> extends [infer _2, infer Input extends string] ? (TExpr<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'infer', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown, unknown] | [unknown, unknown], infer Input extends string] ? [TInferTypeMapping<_0>, Input] : [];
type TType<Input extends string> = (TInferType<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TExprPipe<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TExprReadonly<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TExpr<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TTypeMapping<_0>, Input] : [];
type TPropertyKeyNumber<Input extends string> = TNumber<Input> extends [infer _0 extends string, infer Input extends string] ? [TPropertyKeyNumberMapping<_0>, Input] : [];
type TPropertyKeyIdent<Input extends string> = TIdent<Input> extends [infer _0 extends string, infer Input extends string] ? [TPropertyKeyIdentMapping<_0>, Input] : [];
type TPropertyKeyQuoted<Input extends string> = TString<['\'', '\"'], Input> extends [infer _0 extends string, infer Input extends string] ? [TPropertyKeyQuotedMapping<_0>, Input] : [];
type TPropertyKeyIndex<Input extends string> = (TConst<'[', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TConst<':', Input> extends [infer _2, infer Input extends string] ? ((TKeywordInteger<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordString<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TKeywordSymbol<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _3, infer Input extends string] ? (TConst<']', Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TPropertyKeyIndexMapping<_0>, Input] : [];
type TPropertyKey<Input extends string> = (TPropertyKeyNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPropertyKeyIdent<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPropertyKeyQuoted<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPropertyKeyIndex<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TPropertyKeyMapping<_0>, Input] : [];
type TReadonly<Input extends string> = ((TConst<'readonly', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown] | [], infer Input extends string] ? [TReadonlyMapping<_0>, Input] : [];
type TOptional$1<Input extends string> = ((TConst<'?', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown] | [], infer Input extends string] ? [TOptionalMapping<_0>, Input] : [];
type TProperty<Input extends string> = (TReadonly<Input> extends [infer _0, infer Input extends string] ? (TPropertyKey<Input> extends [infer _1, infer Input extends string] ? (TOptional$1<Input> extends [infer _2, infer Input extends string] ? (TConst<':', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TPropertyMapping<_0>, Input] : [];
type TPropertyDelimiter<Input extends string> = ((TConst<',', Input> extends [infer _0, infer Input extends string] ? (TConst<'\n', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<';', Input> extends [infer _0, infer Input extends string] ? (TConst<'\n', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<';', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'\n', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown], infer Input extends string] ? [TPropertyDelimiterMapping<_0>, Input] : [];
type TPropertyList_0<Input extends string, Result extends unknown[] = []> = (TPropertyDelimiter<Input> extends [infer _0, infer Input extends string] ? (TProperty<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TPropertyList_0<Input, [...Result, _0]> : [Result, Input];
type TPropertyList<Input extends string> = ((TProperty<Input> extends [infer _0, infer Input extends string] ? (TPropertyList_0<Input> extends [infer _1, infer Input extends string] ? ((TPropertyDelimiter<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TPropertyListMapping<_0>, Input] : [];
type TProperties$1<Input extends string> = (TConst<'{', Input> extends [infer _0, infer Input extends string] ? (TPropertyList<Input> extends [infer _1, infer Input extends string] ? (TConst<'}', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TPropertiesMapping<_0>, Input] : [];
type T_Object_<Input extends string> = TProperties$1<Input> extends [infer _0 extends unknown, infer Input extends string] ? [T_Object_Mapping<_0>, Input] : [];
type TElementNamed<Input extends string> = ((TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? (TConst<':', Input> extends [infer _2, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<':', Input> extends [infer _1, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? (TConst<':', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<':', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown] | [unknown, unknown, unknown, unknown] | [unknown, unknown, unknown], infer Input extends string] ? [TElementNamedMapping<_0>, Input] : [];
type TElementBase<Input extends string> = (TElementNamed<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : (TReadonly<Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? (TOptional$1<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown | [unknown, unknown, unknown], infer Input extends string] ? [TElementBaseMapping<_0>, Input] : [];
type TElement<Input extends string> = ((TConst<'...', Input> extends [infer _0, infer Input extends string] ? (TElementBase<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TElementBase<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown], infer Input extends string] ? [TElementMapping<_0>, Input] : [];
type TElementList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TElement<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TElementList_0<Input, [...Result, _0]> : [Result, Input];
type TElementList<Input extends string> = ((TElement<Input> extends [infer _0, infer Input extends string] ? (TElementList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TElementListMapping<_0>, Input] : [];
type T_Tuple_<Input extends string> = (TConst<'[', Input> extends [infer _0, infer Input extends string] ? (TElementList<Input> extends [infer _1, infer Input extends string] ? (TConst<']', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [T_Tuple_Mapping<_0>, Input] : [];
type TParameterReadonlyOptional<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? (TConst<':', Input> extends [infer _2, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TParameterReadonlyOptionalMapping<_0>, Input] : [];
type TParameterReadonly<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<':', Input> extends [infer _1, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown], infer Input extends string] ? [TParameterReadonlyMapping<_0>, Input] : [];
type TParameterOptional<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? (TConst<':', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown], infer Input extends string] ? [TParameterOptionalMapping<_0>, Input] : [];
type TParameterType<Input extends string> = (TIdent<Input> extends [infer _0, infer Input extends string] ? (TConst<':', Input> extends [infer _1, infer Input extends string] ? (TType<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TParameterTypeMapping<_0>, Input] : [];
type TParameterBase<Input extends string> = (TParameterReadonlyOptional<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TParameterReadonly<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TParameterOptional<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TParameterType<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TParameterBaseMapping<_0>, Input] : [];
type TParameter<Input extends string> = ((TConst<'...', Input> extends [infer _0, infer Input extends string] ? (TParameterBase<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TParameterBase<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown], infer Input extends string] ? [TParameterMapping<_0>, Input] : [];
type TParameterList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TParameter<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TParameterList_0<Input, [...Result, _0]> : [Result, Input];
type TParameterList<Input extends string> = ((TParameter<Input> extends [infer _0, infer Input extends string] ? (TParameterList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TParameterListMapping<_0>, Input] : [];
type T_Function_<Input extends string> = (TConst<'(', Input> extends [infer _0, infer Input extends string] ? (TParameterList<Input> extends [infer _1, infer Input extends string] ? (TConst<')', Input> extends [infer _2, infer Input extends string] ? (TConst<'=>', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [T_Function_Mapping<_0>, Input] : [];
type T_Constructor_<Input extends string> = (TConst<'new', Input> extends [infer _0, infer Input extends string] ? (TConst<'(', Input> extends [infer _1, infer Input extends string] ? (TParameterList<Input> extends [infer _2, infer Input extends string] ? (TConst<')', Input> extends [infer _3, infer Input extends string] ? (TConst<'=>', Input> extends [infer _4, infer Input extends string] ? (TType<Input> extends [infer _5, infer Input extends string] ? [[_0, _1, _2, _3, _4, _5], Input] : []) : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [T_Constructor_Mapping<_0>, Input] : [];
type TMappedReadonly<Input extends string> = ((TConst<'+', Input> extends [infer _0, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'-', Input> extends [infer _0, infer Input extends string] ? (TConst<'readonly', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'readonly', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown] | [], infer Input extends string] ? [TMappedReadonlyMapping<_0>, Input] : [];
type TMappedOptional<Input extends string> = ((TConst<'+', Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'-', Input> extends [infer _0, infer Input extends string] ? (TConst<'?', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'?', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown] | [], infer Input extends string] ? [TMappedOptionalMapping<_0>, Input] : [];
type TMappedAs<Input extends string> = ((TConst<'as', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [], infer Input extends string] ? [TMappedAsMapping<_0>, Input] : [];
type T_Mapped_<Input extends string> = (TConst<'{', Input> extends [infer _0, infer Input extends string] ? (TMappedReadonly<Input> extends [infer _1, infer Input extends string] ? (TConst<'[', Input> extends [infer _2, infer Input extends string] ? (TIdent<Input> extends [infer _3, infer Input extends string] ? (TConst<'in', Input> extends [infer _4, infer Input extends string] ? (TType<Input> extends [infer _5, infer Input extends string] ? (TMappedAs<Input> extends [infer _6, infer Input extends string] ? (TConst<']', Input> extends [infer _7, infer Input extends string] ? (TMappedOptional<Input> extends [infer _8, infer Input extends string] ? (TConst<':', Input> extends [infer _9, infer Input extends string] ? (TType<Input> extends [infer _10, infer Input extends string] ? (TOptionalSemiColon<Input> extends [infer _11, infer Input extends string] ? (TConst<'}', Input> extends [infer _12, infer Input extends string] ? [[_0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10, _11, _12], Input] : []) : []) : []) : []) : []) : []) : []) : []) : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [T_Mapped_Mapping<_0>, Input] : [];
type TReference<Input extends string> = TIdent<Input> extends [infer _0 extends string, infer Input extends string] ? [TReferenceMapping<_0>, Input] : [];
type TWithBigInt<Input extends string> = TBigInt<Input> extends [infer _0 extends string, infer Input extends string] ? [TWithBigIntMapping<_0>, Input] : [];
type TWithNumber<Input extends string> = TNumber<Input> extends [infer _0 extends string, infer Input extends string] ? [TWithNumberMapping<_0>, Input] : [];
type TWithBoolean<Input extends string> = (TConst<'true', Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TConst<'false', Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends 'true' | 'false', infer Input extends string] ? [TWithBooleanMapping<_0>, Input] : [];
type TWithString<Input extends string> = TString<['\"', '\''], Input> extends [infer _0 extends string, infer Input extends string] ? [TWithStringMapping<_0>, Input] : [];
type TWithNull<Input extends string> = TConst<'null', Input> extends [infer _0 extends 'null', infer Input extends string] ? [TWithNullMapping<_0>, Input] : [];
type TWithUndefined<Input extends string> = TConst<'undefined', Input> extends [infer _0 extends 'undefined', infer Input extends string] ? [TWithUndefinedMapping<_0>, Input] : [];
type TWithProperty<Input extends string> = (TPropertyKey<Input> extends [infer _0, infer Input extends string] ? (TConst<':', Input> extends [infer _1, infer Input extends string] ? (TWithValue<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TWithPropertyMapping<_0>, Input] : [];
type TWithPropertyList_0<Input extends string, Result extends unknown[] = []> = (TPropertyDelimiter<Input> extends [infer _0, infer Input extends string] ? (TWithProperty<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TWithPropertyList_0<Input, [...Result, _0]> : [Result, Input];
type TWithPropertyList<Input extends string> = ((TWithProperty<Input> extends [infer _0, infer Input extends string] ? (TWithPropertyList_0<Input> extends [infer _1, infer Input extends string] ? ((TPropertyDelimiter<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TWithPropertyListMapping<_0>, Input] : [];
type TWithObject<Input extends string> = (TConst<'{', Input> extends [infer _0, infer Input extends string] ? (TWithPropertyList<Input> extends [infer _1, infer Input extends string] ? (TConst<'}', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TWithObjectMapping<_0>, Input] : [];
type TWithElementList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TWithValue<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TWithElementList_0<Input, [...Result, _0]> : [Result, Input];
type TWithElementList<Input extends string> = ((TWithValue<Input> extends [infer _0, infer Input extends string] ? (TWithElementList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TWithElementListMapping<_0>, Input] : [];
type TWithArray<Input extends string> = (TConst<'[', Input> extends [infer _0, infer Input extends string] ? (TWithElementList<Input> extends [infer _1, infer Input extends string] ? (TConst<']', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TWithArrayMapping<_0>, Input] : [];
type TWithValue<Input extends string> = (TWithBigInt<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithBoolean<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithString<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithNull<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithUndefined<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithObject<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TWithArray<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TWithValueMapping<_0>, Input] : [];
type TPatternBigInt<Input extends string> = TConst<'-?(?:0|[1-9][0-9]*)n', Input> extends [infer _0 extends '-?(?:0|[1-9][0-9]*)n', infer Input extends string] ? [TPatternBigIntMapping<_0>, Input] : [];
type TPatternString<Input extends string> = TConst<'.*', Input> extends [infer _0 extends '.*', infer Input extends string] ? [TPatternStringMapping<_0>, Input] : [];
type TPatternNumber<Input extends string> = TConst<'-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?', Input> extends [infer _0 extends '-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?', infer Input extends string] ? [TPatternNumberMapping<_0>, Input] : [];
type TPatternInteger<Input extends string> = TConst<'-?(?:0|[1-9][0-9]*)', Input> extends [infer _0 extends '-?(?:0|[1-9][0-9]*)', infer Input extends string] ? [TPatternIntegerMapping<_0>, Input] : [];
type TPatternNever<Input extends string> = TConst<'(?!)', Input> extends [infer _0 extends '(?!)', infer Input extends string] ? [TPatternNeverMapping<_0>, Input] : [];
type TPatternText<Input extends string> = TUntil_1<['-?(?:0|[1-9][0-9]*)n', '.*', '-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?', '-?(?:0|[1-9][0-9]*)', '(?!)', '(', ')', '$', '|'], Input> extends [infer _0 extends string, infer Input extends string] ? [TPatternTextMapping<_0>, Input] : [];
type TPatternBase<Input extends string> = (TPatternBigInt<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternString<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternNumber<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternInteger<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternNever<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternGroup<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternText<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TPatternBaseMapping<_0>, Input] : [];
type TPatternGroup<Input extends string> = (TConst<'(', Input> extends [infer _0, infer Input extends string] ? (TPatternBody<Input> extends [infer _1, infer Input extends string] ? (TConst<')', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TPatternGroupMapping<_0>, Input] : [];
type TPatternUnion<Input extends string> = ((TPatternTerm<Input> extends [infer _0, infer Input extends string] ? (TConst<'|', Input> extends [infer _1, infer Input extends string] ? (TPatternUnion<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TPatternTerm<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [unknown] | [], infer Input extends string] ? [TPatternUnionMapping<_0>, Input] : [];
type TPatternTerm<Input extends string> = (TPatternBase<Input> extends [infer _0, infer Input extends string] ? (TPatternBody<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TPatternTermMapping<_0>, Input] : [];
type TPatternBody<Input extends string> = (TPatternUnion<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TPatternTerm<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TPatternBodyMapping<_0>, Input] : [];
type TPattern<Input extends string> = (TConst<'^', Input> extends [infer _0, infer Input extends string] ? (TPatternBody<Input> extends [infer _1, infer Input extends string] ? (TConst<'$', Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TPatternMapping<_0>, Input] : [];
type TInterfaceDeclarationHeritageList_0<Input extends string, Result extends unknown[] = []> = (TConst<',', Input> extends [infer _0, infer Input extends string] ? (TType<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TInterfaceDeclarationHeritageList_0<Input, [...Result, _0]> : [Result, Input];
type TInterfaceDeclarationHeritageList<Input extends string> = ((TType<Input> extends [infer _0, infer Input extends string] ? (TInterfaceDeclarationHeritageList_0<Input> extends [infer _1, infer Input extends string] ? ((TConst<',', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TInterfaceDeclarationHeritageListMapping<_0>, Input] : [];
type TInterfaceDeclarationHeritage<Input extends string> = ((TConst<'extends', Input> extends [infer _0, infer Input extends string] ? (TInterfaceDeclarationHeritageList<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [], infer Input extends string] ? [TInterfaceDeclarationHeritageMapping<_0>, Input] : [];
type TInterfaceDeclarationGeneric<Input extends string> = (TConst<'interface', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TGenericParameters<Input> extends [infer _2, infer Input extends string] ? (TInterfaceDeclarationHeritage<Input> extends [infer _3, infer Input extends string] ? (TProperties$1<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TInterfaceDeclarationGenericMapping<_0>, Input] : [];
type TInterfaceDeclaration<Input extends string> = (TConst<'interface', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TInterfaceDeclarationHeritage<Input> extends [infer _2, infer Input extends string] ? (TProperties$1<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown], infer Input extends string] ? [TInterfaceDeclarationMapping<_0>, Input] : [];
type TTypeAliasDeclarationGeneric<Input extends string> = (TConst<'type', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TGenericParameters<Input> extends [infer _2, infer Input extends string] ? (TConst<'=', Input> extends [infer _3, infer Input extends string] ? (TType<Input> extends [infer _4, infer Input extends string] ? [[_0, _1, _2, _3, _4], Input] : []) : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown, unknown], infer Input extends string] ? [TTypeAliasDeclarationGenericMapping<_0>, Input] : [];
type TTypeAliasDeclaration<Input extends string> = (TConst<'type', Input> extends [infer _0, infer Input extends string] ? (TIdent<Input> extends [infer _1, infer Input extends string] ? (TConst<'=', Input> extends [infer _2, infer Input extends string] ? (TType<Input> extends [infer _3, infer Input extends string] ? [[_0, _1, _2, _3], Input] : []) : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown, unknown], infer Input extends string] ? [TTypeAliasDeclarationMapping<_0>, Input] : [];
type TExportKeyword<Input extends string> = ((TConst<'export', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown] | [], infer Input extends string] ? [TExportKeywordMapping<_0>, Input] : [];
type TModuleDeclarationDelimiter<Input extends string> = ((TConst<';', Input> extends [infer _0, infer Input extends string] ? (TConst<'\n', Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<';', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : (TConst<'\n', Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : []) extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown] | [unknown], infer Input extends string] ? [TModuleDeclarationDelimiterMapping<_0>, Input] : [];
type TModuleDeclarationList_0<Input extends string, Result extends unknown[] = []> = (TModuleDeclarationDelimiter<Input> extends [infer _0, infer Input extends string] ? (TModuleDeclaration<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0, infer Input extends string] ? TModuleDeclarationList_0<Input, [...Result, _0]> : [Result, Input];
type TModuleDeclarationList<Input extends string> = ((TModuleDeclaration<Input> extends [infer _0, infer Input extends string] ? (TModuleDeclarationList_0<Input> extends [infer _1, infer Input extends string] ? ((TModuleDeclarationDelimiter<Input> extends [infer _0, infer Input extends string] ? [[_0], Input] : [[], Input]) extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0, infer Input extends string] ? [_0, Input] : [[], Input] extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends [unknown, unknown, unknown] | [], infer Input extends string] ? [TModuleDeclarationListMapping<_0>, Input] : [];
type TModuleDeclaration<Input extends string> = (TExportKeyword<Input> extends [infer _0, infer Input extends string] ? ((TInterfaceDeclarationGeneric<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TInterfaceDeclaration<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TTypeAliasDeclarationGeneric<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TTypeAliasDeclaration<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _1, infer Input extends string] ? (TOptionalSemiColon<Input> extends [infer _2, infer Input extends string] ? [[_0, _1, _2], Input] : []) : []) : []) extends [infer _0 extends [unknown, unknown, unknown], infer Input extends string] ? [TModuleDeclarationMapping<_0>, Input] : [];
type TModule$1<Input extends string> = (TModuleDeclaration<Input> extends [infer _0, infer Input extends string] ? (TModuleDeclarationList<Input> extends [infer _1, infer Input extends string] ? [[_0, _1], Input] : []) : []) extends [infer _0 extends [unknown, unknown], infer Input extends string] ? [TModuleMapping<_0>, Input] : [];
type TScript$1<Input extends string> = (TModule$1<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TGenericType<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : TType<Input> extends [infer _0, infer Input extends string] ? [_0, Input] : []) extends [infer _0 extends unknown, infer Input extends string] ? [TScriptMapping<_0>, Input] : [];

/** Parses a Template into TemplateLiteral types */
type TParseTemplateIntoTypes<Template extends string, Parsed extends [TSchema[], string] | [] = TTemplateLiteralTypes<`\`${Template}\``>, Result extends TSchema = Parsed extends [infer Types extends TSchema[], string] ? Types : TUnreachable> = Result;

type StaticUnion<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Types extends TSchema[], Result extends unknown = never> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? StaticUnion<Direction, Context, This, Right, Result | StaticType<Direction, Context, This, Left>> : Result);
/** Represents a logical Union type. */
interface TUnion<Types extends TSchema[] = TSchema[]> extends TSchema {
    '~kind': 'Union';
    anyOf: Types;
}
/** Creates a Union type. */
declare function Union<Types extends TSchema[]>(anyOf: [...Types], options?: TSchemaOptions): TUnion<Types>;
/** Returns true if the given value is TUnion. */
declare function IsUnion(value: unknown): value is TUnion;

/** Parses a Pattern into a sequence of TemplateLiteral types. A result of [] indicates failure to parse. */
type TParsePatternIntoTypes<Pattern extends string, Parsed extends [TSchema[], string] | [] = TPattern<Pattern>, Result extends TSchema[] = Parsed extends [infer Types extends TSchema[], string] ? Types : []> = Result;

type TFromLiteral$5<Template extends string, Value extends TLiteralValue> = `${Template}${Value}`;
type TFromBigInt<Template extends string> = `${Template}${bigint}`;
type TFromString<Template extends string> = `${Template}${string}`;
type TFromNumber<Template extends string> = `${Template}${number}`;
type TFromInteger<Template extends string> = `${Template}${number}`;
type TFromUnion$8<Template extends string, Types extends TSchema[], Result extends string = never> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$8<Template, Right, Result | TFromType$i<'', Left>> : `${Template}${Result}`);
type TFromType$i<Template extends string, Type extends TSchema, Result extends string = (Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$8<Template, Types> : Type extends TLiteral<infer Value extends TLiteralValue> ? TFromLiteral$5<Template, Value> : Type extends TBigInt$1 ? TFromBigInt<Template> : Type extends TString$1 ? TFromString<Template> : Type extends TNumber$1 ? TFromNumber<Template> : Type extends TInteger$1 ? TFromInteger<Template> : never)> = Result;
type TFromSpan<Template extends string, Types extends TSchema[]> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromSpan<TFromType$i<Template, Left>, Right> : Template);
type TTemplateLiteralStatic<Pattern extends string, Types extends TSchema[] = TParsePatternIntoTypes<Pattern>> = TFromSpan<'', Types>;

type TTupleElementsToProperties<Types extends TSchema[], Result extends TProperties = {}> = (Types extends [...infer Left extends TSchema[], infer Right extends TSchema] ? TTupleElementsToProperties<Left, {
    [_ in Left['length']]: Right;
} & Result> : {
    [Key in keyof Result]: Result[Key];
});
type TTupleToObject<Type extends TTuple, Properties extends TProperties = TTupleElementsToProperties<Type['items']>, Result extends TSchema = TObject<Properties>> = Result;

type TRemoveOptionalOperation<Type extends TSchema, Result extends TSchema = Type extends TOptional<infer Type extends TSchema> ? TRemoveOptionalOperation<Type> : Type> = Result;
type TRemoveOptionalAction<Type extends TSchema, Result extends TSchema = TRemoveOptionalOperation<Type>> = Result;
type TRemoveOptionalInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TRemoveOptionalAction<InstantiateType>;

type TRemoveReadonlyOperation<Type extends TSchema, Result extends TSchema = Type extends TReadonly$1<infer Type extends TSchema> ? TRemoveReadonlyOperation<Type> : Type> = Result;
type TRemoveReadonlyAction<Type extends TSchema, Result extends TSchema = TRemoveReadonlyOperation<Type>> = Result;
type TRemoveReadonlyInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TRemoveReadonlyAction<InstantiateType>;

type TEvaluatePropertyIntersect<Left extends TSchema, Right extends TSchema, IsReadonly extends boolean = Left extends TReadonly$1 ? Right extends TReadonly$1 ? true : false : false, IsOptional extends boolean = Left extends TOptional ? Right extends TOptional ? true : false : false, Evaluated extends TSchema = TEvaluateIntersect<[Left, Right]>, Property extends TSchema = TRemoveReadonlyAction<TRemoveOptionalAction<Evaluated>>> = ([
    IsReadonly,
    IsOptional
] extends [true, true] ? TAddReadonlyAction<TAddOptionalAction<Property>> : [
    IsReadonly,
    IsOptional
] extends [true, false] ? TAddReadonlyAction<Property> : [
    IsReadonly,
    IsOptional
] extends [false, true] ? TAddOptionalAction<Property> : Property);
type TEvaluatePropertyUnion<Left extends TSchema, Right extends TSchema, IsReadonly extends boolean = Left extends TReadonly$1 ? true : Right extends TReadonly$1 ? true : false, IsOptional extends boolean = Left extends TOptional ? true : Right extends TOptional ? true : false, LeftProperty extends TSchema = TRemoveReadonlyAction<TRemoveOptionalAction<Left>>, RightProperty extends TSchema = TRemoveReadonlyAction<TRemoveOptionalAction<Right>>, Property extends TSchema = TEvaluateUnion<[LeftProperty, RightProperty]>> = ([
    IsReadonly,
    IsOptional
] extends [true, true] ? TAddReadonlyAction<TAddOptionalAction<Property>> : [
    IsReadonly,
    IsOptional
] extends [true, false] ? TAddReadonlyAction<Property> : [
    IsReadonly,
    IsOptional
] extends [false, true] ? TAddOptionalAction<Property> : Property);

type TCompositePropertyKey<Left extends TProperties, Right extends TProperties, Key extends PropertyKey, Result extends TSchema = (Key extends keyof Left ? Key extends keyof Right ? TEvaluatePropertyIntersect<Left[Key], Right[Key]> : Left[Key] : Key extends keyof Right ? Right[Key] : TNever)> = Result;
type TCompositeProperties<Left extends TProperties, Right extends TProperties, Keys extends PropertyKey = keyof (Left & Right), Result extends TProperties = {
    [Key in Keys]: TCompositePropertyKey<Left, Right, Key>;
}> = Result;
type TGetProperties<Type extends TSchema, Result extends TProperties = (Type extends TObject<infer Properties extends TProperties> ? Properties : Type extends TTuple<infer Types extends TSchema[]> ? TTupleElementsToProperties<Types> : {})> = Result;
type TComposite<Left extends TSchema, Right extends TSchema, LeftProperties extends TProperties = TGetProperties<Left>, RightProperties extends TProperties = TGetProperties<Right>, Properties extends TProperties = TCompositeProperties<LeftProperties, RightProperties>, Result extends TSchema = TObject<Properties>> = Result;

type TNarrowCompareRule<Left extends TSchema, Right extends TSchema, Result extends TCompareResult = TCompare<Left, Right>> = (Result extends typeof CompareResultLeftInside ? Left : Result extends typeof CompareResultRightInside ? Right : Result extends typeof CompareResultEqual ? Right : TNever);
type TCanComposite<Type extends TSchema> = (Type extends TObject<infer _ extends TProperties> ? true : Type extends TTuple<infer _ extends TSchema[]> ? true : false);
type TNarrowCompositeRule<Left extends TSchema, Right extends TSchema, CanCompositeLeft extends boolean = TCanComposite<Left>, CanCompositeRight extends boolean = TCanComposite<Right>> = ([
    CanCompositeLeft,
    CanCompositeRight
] extends [true, true] ? TComposite<Left, Right> : [
    CanCompositeLeft,
    CanCompositeRight
] extends [true, false] ? Left : [
    CanCompositeLeft,
    CanCompositeRight
] extends [false, true] ? Right : TNarrowCompareRule<Left, Right>);
type TNarrow<Left extends TSchema, Right extends TSchema> = (Left extends TNever ? TNever : Left extends TAny ? TAny : Left extends TUnknown ? Right : Right extends TNever ? TNever : Right extends TAny ? TAny : Right extends TUnknown ? Left : TNarrowCompositeRule<Left, Right>);

type TShouldEvaluate<Left extends TSchema, Right extends TSchema, IsUnionLeft extends boolean = Left extends TUnion ? true : false, IsUnionRight extends boolean = Right extends TUnion ? true : false, Result extends boolean = IsUnionLeft extends true ? true : IsUnionRight extends true ? true : false> = Result;
type TDistributeOperation<Left extends TSchema, Right extends TSchema, EvaluatedLeft extends TSchema = TEvaluateType<Left>, EvaluatedRight extends TSchema = TEvaluateType<Right>, ShouldEvaluate extends boolean = TShouldEvaluate<EvaluatedLeft, EvaluatedRight>, Result extends TSchema = [ShouldEvaluate] extends [true] ? TEvaluateIntersect<[EvaluatedLeft, EvaluatedRight]> : TNarrow<EvaluatedLeft, EvaluatedRight>> = Result;
type TDistributeType<Type extends TSchema, Distribution extends TSchema[], Result extends TSchema[] = []> = (Distribution extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TDistributeType<Type, Right, [...Result, TDistributeOperation<Left, Type>]> : Result extends [] ? [Type] : Result);
type TDistributeUnion<Types extends TSchema[], Distribution extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TDistributeUnion<Right, Distribution, [...Result, ...TDistribute$1<[Left], Distribution>]> : Result);
type TDistribute$1<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? Left extends TUnion<infer UnionTypes extends TSchema[]> ? TDistribute$1<Right, TDistributeUnion<UnionTypes, Result>> : TDistribute$1<Right, TDistributeType<Left, Result>> : Result);

type StaticUnsafe<Type extends unknown> = Type;
/** Represents an Unsafe type. */
interface TUnsafe<Type extends unknown = unknown> extends TSchema {
    '~unsafe': Type;
}
/** Creates a Unsafe type. */
declare function Unsafe<Type extends unknown>(schema: TSchema): TUnsafe<Type>;
/** Returns true if the given value is TUnsafe. */
declare function IsUnsafe(value: unknown): value is TUnsafe;

type TResult = TExtendsUnion$1 | TExtendsTrue | TExtendsFalse;
interface TExtendsUnion$1<Inferred extends TProperties = TProperties> {
    '~kind': 'ExtendsUnion';
    inferred: Inferred;
}
declare function ExtendsUnion<Inferred extends TProperties>(inferred: TProperties): TExtendsUnion$1<Inferred>;
declare function IsExtendsUnion(value: unknown): value is TExtendsUnion$1;
interface TExtendsTrue<Inferred extends TProperties = TProperties> {
    '~kind': 'ExtendsTrue';
    inferred: Inferred;
}
declare function ExtendsTrue<Inferred extends TProperties>(inferred: TProperties): TExtendsTrue<Inferred>;
declare function IsExtendsTrue(value: unknown): value is TExtendsTrue;
interface TExtendsFalse {
    type: 'ExtendsFalse';
}
declare function ExtendsFalse(): TExtendsFalse;
declare function IsExtendsFalse(value: unknown): value is TExtendsFalse;
type TExtendsTrueLike<Inferred extends TProperties = TProperties> = TExtendsUnion$1<Inferred> | TExtendsTrue<Inferred>;
declare function IsExtendsTrueLike(value: unknown): value is TExtendsTrueLike;
type MatchTrueLike = (inferred: TProperties) => unknown;
type MatchFalse = () => unknown;
declare function Match$1(result: TResult, true_: MatchTrueLike, false_: MatchFalse): unknown;

declare const result_d_ExtendsFalse: typeof ExtendsFalse;
declare const result_d_ExtendsTrue: typeof ExtendsTrue;
declare const result_d_ExtendsUnion: typeof ExtendsUnion;
declare const result_d_IsExtendsFalse: typeof IsExtendsFalse;
declare const result_d_IsExtendsTrue: typeof IsExtendsTrue;
declare const result_d_IsExtendsTrueLike: typeof IsExtendsTrueLike;
declare const result_d_IsExtendsUnion: typeof IsExtendsUnion;
type result_d_MatchFalse = MatchFalse;
type result_d_MatchTrueLike = MatchTrueLike;
type result_d_TExtendsFalse = TExtendsFalse;
type result_d_TExtendsTrue<Inferred extends TProperties = TProperties> = TExtendsTrue<Inferred>;
type result_d_TExtendsTrueLike<Inferred extends TProperties = TProperties> = TExtendsTrueLike<Inferred>;
type result_d_TResult = TResult;
declare namespace result_d {
  export { result_d_ExtendsFalse as ExtendsFalse, result_d_ExtendsTrue as ExtendsTrue, result_d_ExtendsUnion as ExtendsUnion, result_d_IsExtendsFalse as IsExtendsFalse, result_d_IsExtendsTrue as IsExtendsTrue, result_d_IsExtendsTrueLike as IsExtendsTrueLike, result_d_IsExtendsUnion as IsExtendsUnion, Match$1 as Match };
  export type { result_d_MatchFalse as MatchFalse, result_d_MatchTrueLike as MatchTrueLike, result_d_TExtendsFalse as TExtendsFalse, result_d_TExtendsTrue as TExtendsTrue, result_d_TExtendsTrueLike as TExtendsTrueLike, TExtendsUnion$1 as TExtendsUnion, result_d_TResult as TResult };
}

type TExtendsRightInfer<Inferred extends TProperties, Name extends string, Left extends TSchema, Right extends TSchema, Result extends TResult = (TExtendsLeft<Inferred, Left, Right> extends TExtendsTrueLike<infer CheckInferred extends TProperties> ? TExtendsTrue<TAssign<TAssign<Inferred, CheckInferred>, {
    [_ in Name]: Left;
}>> : TExtendsFalse)> = Result;
type TExtendsRightAny<Inferred extends TProperties, _Left extends TSchema, Result extends TResult = TExtendsTrue<Inferred>> = Result;
type TExtendsRightDependent<Inferred extends TProperties, Left extends TSchema, If extends TSchema, Then extends TSchema, Else extends TSchema, Result extends TResult = TExtendsLeft<Inferred, Left, If> extends TExtendsTrueLike<infer Inferred extends TProperties> ? (TExtendsLeft<Inferred, Left, Then> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsTrue<Inferred> : TExtendsFalse) : (TExtendsLeft<Inferred, Left, Else> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsTrue<Inferred> : TExtendsFalse)> = Result;
type TExtendsRightEnum<Inferred extends TProperties, Left extends TSchema, Right extends TEnumValue[], Evaluated extends TSchema = TEvaluateEnum<Right>> = TExtendsLeft<Inferred, Left, Evaluated>;
type TExtendsRightIntersect<Inferred extends TProperties, Left extends TSchema, Right extends TSchema[]> = (Right extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsLeft<Inferred, Left, Head> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsRightIntersect<Inferred, Left, Tail> : TExtendsFalse : TExtendsTrue<Inferred>);
type TExtendsRightTemplateLiteral<Inferred extends TProperties, Left extends TSchema, Right extends string, Evaluated extends TSchema = TEvaluateTemplateLiteral<Right>> = TExtendsLeft<Inferred, Left, Evaluated>;
type TExtendsRightUnion<Inferred extends TProperties, Left extends TSchema, Right extends TSchema[]> = (Right extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsLeft<Inferred, Left, Head> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsTrue<Inferred> : TExtendsRightUnion<Inferred, Left, Tail> : TExtendsFalse);
type TExtendsRight<Inferred extends TProperties, Left extends TSchema, Right extends TSchema> = (Right extends TAny ? TExtendsRightAny<Inferred, Left> : Right extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TExtendsRightDependent<Inferred, Left, If, Then, Else> : Right extends TEnum<infer Values extends TEnumValue[]> ? TExtendsRightEnum<Inferred, Left, Values> : Right extends TInfer<infer Name extends string, infer Type extends TSchema> ? TExtendsRightInfer<Inferred, Name, Left, Type> : Right extends TTemplateLiteral<infer Pattern extends string> ? TExtendsRightTemplateLiteral<Inferred, Left, Pattern> : Right extends TIntersect<infer Types extends TSchema[]> ? TExtendsRightIntersect<Inferred, Left, Types> : Right extends TUnion<infer Types extends TSchema[]> ? TExtendsRightUnion<Inferred, Left, Types> : Right extends TUnknown ? TExtendsTrue<Inferred> : TExtendsFalse);

type TExtendsAny<Inferred extends TProperties, Left extends TAny, Right extends TSchema> = (Right extends TInfer ? TExtendsRight<Inferred, Left, Right> : Right extends TAny ? TExtendsTrue<Inferred> : Right extends TUnknown ? TExtendsTrue<Inferred> : TExtendsUnion$1<Inferred>);

type TExtendsImmutable<Left extends TSchema, Right extends TSchema, IsImmutableLeft extends boolean = Left extends TImmutable ? true : false, IsImmutableRight extends boolean = Right extends TImmutable ? true : false, Result extends boolean = [
    IsImmutableLeft,
    IsImmutableRight
] extends [true, true] ? true : [
    IsImmutableLeft,
    IsImmutableRight
] extends [false, true] ? true : [
    IsImmutableLeft,
    IsImmutableRight
] extends [true, false] ? false : true> = Result;
type TExtendsArray<Inferred extends TProperties, ArrayLeft extends TSchema, Left extends TSchema, Right extends TSchema> = (Right extends TArray<infer Type extends TSchema> ? TExtendsImmutable<ArrayLeft, Right> extends true ? TExtendsLeft<Inferred, Left, Type> : TExtendsFalse : TExtendsRight<Inferred, ArrayLeft, Right>);

type TExtendsBigInt<Inferred extends TProperties, Left extends TBigInt$1, Right extends TSchema> = (Right extends TBigInt$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsBoolean<Inferred extends TProperties, Left extends TBoolean, Right extends TSchema> = (Right extends TBoolean ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TParameterCompare<Inferred extends TProperties, Left extends TSchema, LeftRest extends TSchema[], Right extends TSchema, RightRest extends TSchema[], CheckLeft extends TSchema = Right extends TInfer ? Left : Right, CheckRight extends TSchema = Right extends TInfer ? Right : Left, IsLeftOptional extends boolean = Left extends TOptional ? true : false, IsRightOptional extends boolean = Right extends TOptional ? true : false> = ([
    IsLeftOptional,
    IsRightOptional
] extends [false, true] ? TExtendsFalse : TExtendsLeft<Inferred, CheckLeft, CheckRight> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsParameters<Inferred, LeftRest, RightRest> : TExtendsFalse);
type TParameterRight<Inferred extends TProperties, Left extends TSchema, LeftRest extends TSchema[], RightRest extends TSchema[]> = (RightRest extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TParameterCompare<Inferred, Left, LeftRest, Head, Tail> : Left extends TOptional ? TExtendsTrue<Inferred> : TExtendsFalse);
type TParameterLeft<Inferred extends TProperties, LeftRest extends TSchema[], RightRest extends TSchema[]> = (LeftRest extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TParameterRight<Inferred, Head, Tail, RightRest> : TExtendsTrue<Inferred>);
type TExtendsParameters<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema[]> = TParameterLeft<Inferred, Left, Right>;

type StaticVoid = void;
/** Represents a Void type. */
interface TVoid extends TSchema {
    '~kind': 'Void';
    type: 'void';
}
/** Creates a Void type. */
declare function Void(options?: TSchemaOptions): TVoid;
/** Returns true if the given value is TVoid. */
declare function IsVoid(value: unknown): value is TVoid;

type TExtendsReturnType<Inferred extends TProperties, Left extends TSchema, Right extends TSchema> = (Right extends TVoid ? TExtendsTrue<Inferred> : TExtendsLeft<Inferred, Left, Right>);

type TExtendsConstructor<Inferred extends TProperties, Parameters extends TSchema[], InstanceType extends TSchema, Right extends TSchema> = (Right extends TAny ? TExtendsTrue<Inferred> : Right extends TUnknown ? TExtendsTrue<Inferred> : Right extends TConstructor ? TExtendsParameters<Inferred, Parameters, Right['parameters']> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsReturnType<Inferred, InstanceType, Right['instanceType']> : TExtendsFalse : TExtendsFalse);

type TExtendsDependent<Inferred extends TProperties, If extends TSchema, Then extends TSchema, Else extends TSchema, Right extends TSchema> = (TExtendsLeft<Inferred, If, Right> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsLeft<Inferred, Then, Right> : TExtendsLeft<Inferred, Else, Right>);

type TExtendsEnum<Inferred extends TProperties, Left extends TEnumValue[], Right extends TSchema, Evaluated extends TSchema = TEvaluateEnum<Left>> = TExtendsLeft<Inferred, Evaluated, Right>;

type TExtendsFunction<Inferred extends TProperties, Parameters extends TSchema[], ReturnType extends TSchema, Right extends TSchema> = (Right extends TAny ? TExtendsTrue<Inferred> : Right extends TUnknown ? TExtendsTrue<Inferred> : Right extends TFunction ? TExtendsParameters<Inferred, Parameters, Right['parameters']> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsReturnType<Inferred, ReturnType, Right['returnType']> : TExtendsFalse : TExtendsFalse);

type TExtendsInteger<Inferred extends TProperties, Left extends TInteger$1, Right extends TSchema> = (Right extends TInteger$1 ? TExtendsTrue<Inferred> : Right extends TNumber$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsIntersect<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema, Evaluated extends TSchema = TEvaluateIntersect<Left>> = TExtendsLeft<Inferred, Evaluated, Right>;

type TExtendsLiteralValue<Inferred extends TProperties, Left extends TLiteralValue, Right extends TLiteralValue> = (Left extends Right ? TExtendsTrue<Inferred> : TExtendsFalse);
type TExtendsLiteralBigInt<Inferred extends TProperties, Left extends bigint, Right extends TSchema> = (Right extends TLiteral<infer Value extends bigint> ? TExtendsLiteralValue<Inferred, Left, Value> : Right extends TBigInt$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, TLiteral<Left>, Right>);
type TExtendsLiteralBoolean<Inferred extends TProperties, Left extends boolean, Right extends TSchema> = (Right extends TLiteral<infer Value extends boolean> ? TExtendsLiteralValue<Inferred, Left, Value> : Right extends TBoolean ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, TLiteral<Left>, Right>);
type TExtendsLiteralNumber<Inferred extends TProperties, Left extends number, Right extends TSchema> = (Right extends TLiteral<infer Value extends number> ? TExtendsLiteralValue<Inferred, Left, Value> : Right extends TNumber$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, TLiteral<Left>, Right>);
type TExtendsLiteralString<Inferred extends TProperties, Left extends string, Right extends TSchema> = (Right extends TLiteral<infer Value extends string> ? TExtendsLiteralValue<Inferred, Left, Value> : Right extends TString$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, TLiteral<Left>, Right>);
type TExtendsLiteral<Inferred extends TProperties, Left extends TLiteral, Right extends TSchema> = (Left extends TLiteral<infer Value extends bigint> ? TExtendsLiteralBigInt<Inferred, Value, Right> : Left extends TLiteral<infer Value extends boolean> ? TExtendsLiteralBoolean<Inferred, Value, Right> : Left extends TLiteral<infer Value extends number> ? TExtendsLiteralNumber<Inferred, Value, Right> : Left extends TLiteral<infer Value extends string> ? TExtendsLiteralString<Inferred, Value, Right> : TUnreachable);

type TExtendsNever<Inferred extends TProperties, Left extends TNever, Right extends TSchema> = (Right extends TInfer ? TExtendsRight<Inferred, Left, Right> : TExtendsTrue<Inferred>);

type TExtendsNull<Inferred extends TProperties, Left extends TNull, Right extends TSchema> = (Right extends TNull ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsNumber<Inferred extends TProperties, Left extends TNumber$1, Right extends TSchema> = (Right extends TNumber$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsPropertyOptional<Inferred extends TProperties, Left extends TSchema, Right extends TSchema> = (Left extends TOptional<Left> ? Right extends TOptional<Right> ? TExtendsTrue<Inferred> : TExtendsFalse : TExtendsTrue<Inferred>);
type TExtendsProperty<Inferred extends TProperties, Left extends TSchema, Right extends TSchema> = (Right extends TInfer<string, TNever> ? TExtendsFalse : TExtendsLeft<Inferred, Left, Right> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsPropertyOptional<Inferred, Left, Right> : TExtendsFalse);
type TExtractInferredProperties<Keys extends PropertyKey[], Properties extends Record<PropertyKey, TResult>, Result extends TProperties = {}> = (Keys extends [infer Left extends PropertyKey, ...infer Right extends PropertyKey[]] ? Left extends keyof Properties ? Properties[Left] extends Result.TExtendsTrueLike<infer Inferred extends TProperties> ? TExtractInferredProperties<Right, Properties, Result & Inferred> : TExtractInferredProperties<Right, Properties, Result> : TUnreachable : Result);
type TExtendsPropertiesComparer<Inferred extends TProperties, Left extends TProperties, Right extends TProperties, Properties extends Record<PropertyKey, TExtendsTrue | TExtendsFalse> = {
    [RightKey in keyof Right]: (RightKey extends keyof Left ? TExtendsProperty<{}, Left[RightKey], Right[RightKey]> : Right[RightKey] extends TOptional<Right[RightKey]> ? Right[RightKey] extends TInfer ? TExtendsTrue<TAssign<Inferred, {
        [_ in Right[RightKey]['name']]: Right[RightKey]['extends'];
    }>> : TExtendsTrue<Inferred> : TExtendsFalse);
}, Checked extends boolean = Properties[keyof Right] extends TExtendsTrueLike ? true : false, Extracted extends TProperties = Checked extends true ? TExtractInferredProperties<TUnionToTuple<keyof Properties>, Properties> : {}> = (Checked extends true ? TExtendsTrue<Extracted> : TExtendsFalse);
type TExtendsProperties<Inferred extends TProperties, Left extends TProperties, Right extends TProperties, Compared extends TResult = TExtendsPropertiesComparer<Inferred, Left, Right>> = (Compared extends TExtendsTrueLike<infer ComparedInferred extends TProperties> ? TExtendsTrue<TAssign<Inferred, ComparedInferred>> : TExtendsFalse);
type TExtendsObjectToObject<Inferred extends TProperties, Left extends TProperties, Right extends TProperties> = (TExtendsProperties<Inferred, Left, Right>);
type TRecordMergeInferred<Left extends TProperties, Right extends TProperties, Result extends TProperties = {
    [Key in keyof Right]: Key extends keyof Left ? Left[Key] extends TUnion<infer Types extends TSchema[]> ? TUnion<[...Types, Right[Key]]> : TUnion<[Left[Key], Right[Key]]> : Right[Key];
}> = Result;
type TExtendsRecordComparer<Properties extends TProperties, Keys extends (keyof Properties)[], Type extends TSchema, Result extends TProperties> = (Keys extends [infer Left extends (keyof Properties), ...infer Right extends (keyof Properties)[]] ? TExtendsLeft<{}, Properties[Left], Type> extends Result.TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsRecordComparer<Properties, Right, Type, TRecordMergeInferred<Result, Inferred>> : Result.TExtendsFalse : Result.TExtendsTrue<Result>);
type TExtendsObjectToRecord<Inferred extends TProperties, Properties extends TProperties, _Pattern extends string, Value extends TSchema, Keys extends (keyof Properties)[] = TUnionToTuple<keyof Properties>, Result extends TResult = TExtendsRecordComparer<Properties, Keys, Value, Inferred>> = Result;
type TExtendsObject<Inferred extends TProperties, Left extends TProperties, Right extends TSchema> = (Right extends TRecord<infer Pattern extends string, infer Value extends TSchema> ? TExtendsObjectToRecord<Inferred, Left, Pattern, Value> : Right extends TObject<infer Properties extends TProperties> ? TExtendsObjectToObject<Inferred, Left, Properties> : TExtendsRight<Inferred, TObject<Left>, Right>);

type TFromObject$6<Inferred extends TProperties, Properties extends TProperties> = keyof Properties extends never ? TExtendsTrue<Inferred> : TExtendsFalse;
type TFromRecord$1<Inferred extends TProperties, _LeftKey extends TSchema, LeftValue extends TSchema, _RightKey extends TSchema, RightValue extends TSchema> = (TExtendsLeft<Inferred, LeftValue, RightValue>);
type TExtendsRecord<Inferred extends TProperties, LeftPattern extends string, LeftValue extends TSchema, Right extends TSchema> = (Right extends TRecord<infer Pattern extends string, infer Value extends TSchema> ? TFromRecord$1<Inferred, TRecordPatternToType<LeftPattern>, LeftValue, TRecordPatternToType<Pattern>, Value> : Right extends TObject<infer Properties extends TProperties> ? TFromObject$6<Inferred, Properties> : Right extends TAny ? TExtendsTrue<Inferred> : Right extends TUnknown ? TExtendsTrue<Inferred> : TExtendsFalse);

type TExtendsString<Inferred extends TProperties, Left extends TString$1, Right extends TSchema> = (Right extends TString$1 ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsSymbol<Inferred extends TProperties, Left extends TSymbol, Right extends TSchema> = (Right extends TSymbol ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsTemplateLiteral<Inferred extends TProperties, Pattern extends string, Right extends TSchema, Evaluated extends TSchema = TEvaluateTemplateLiteral<Pattern>> = TExtendsLeft<Inferred, Evaluated, Right>;

/** Represents a Rest instruction. */
interface TRest<Type extends TSchema = TSchema> extends TSchema {
    '~kind': 'Rest';
    type: 'rest';
    items: Type;
}
/** Creates a Rest instruction type. */
declare function Rest<Type extends TSchema>(type: Type): TRest<Type>;
/** Returns true if the given value is TRest. */
declare function IsRest(value: unknown): value is TRest;

interface TInferable<Name extends string = string, Type extends TSchema = TSchema> {
    '~kind': 'Inferrable';
    name: Name;
    type: Type;
}
type TTryRestInferable<Type extends TSchema, Result extends TInferable | undefined = (Type extends TRest<infer RestType extends TSchema> ? RestType extends TInfer<infer Name extends string, infer Type extends TSchema> ? Type extends TArray<infer Type extends TSchema> ? TInferable<Name, Type> : Type extends TUnknown ? TInferable<Name, Type> : undefined : TUnreachable : undefined)> = Result;
type TTryInferable<Type extends TSchema, Result extends TInferable | undefined = (Type extends TInfer<infer Name extends string, infer Type extends TSchema> ? TInferable<Name, Type> : undefined)> = Result;
type TryInferResults<Rest extends TSchema[], Right extends TSchema, Result extends TSchema[] = []> = (Rest extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsLeft<{}, Head, Right> extends Result.TExtendsTrueLike ? TryInferResults<Tail, Right, [...Result, Head]> : undefined : Result);
declare function TryInferResults<Rest extends TSchema[], Right extends TSchema>(rest: [...Rest], right: Right): TryInferResults<Rest, Right>;
type TInferTupleResult<Inferred extends TProperties, Name extends string, Left extends TSchema[], Right extends TSchema, Results extends TSchema[] | undefined = TryInferResults<Left, Right>> = (Results extends [...infer Results extends TSchema[]] ? TExtendsTrue<TAssign<Inferred, {
    [_ in Name]: TTuple<Results>;
}>> : TExtendsFalse);
type TInferUnionResult<Inferred extends TProperties, Name extends string, Left extends TSchema[], Right extends TSchema, Results extends TSchema[] | undefined = TryInferResults<Left, Right>> = (Results extends [...infer Results extends TSchema[]] ? TExtendsTrue<TAssign<Inferred, {
    [_ in Name]: TUnion<Results>;
}>> : TExtendsFalse);

type TReverse<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TReverse<Right, [Left, ...Result]> : Result);
type TApplyReverse<Types extends TSchema[], Reversed extends boolean> = Reversed extends true ? TReverse<Types> : Types;
type TReversed<Types extends TSchema[], First extends TSchema | undefined = Types extends [infer Left extends TSchema, ...infer _ extends TSchema[]] ? Left : undefined, Inferable extends TSchema | undefined = First extends TSchema ? TTryRestInferable<First> : undefined, Result extends boolean = Inferable extends TSchema ? true : false> = Result;
type TElementsCompare<Inferred extends TProperties, Reversed extends boolean, Left extends TSchema, LeftRest extends TSchema[], Right extends TSchema, RightRest extends TSchema[]> = (TExtendsLeft<Inferred, Left, Right> extends TExtendsTrueLike<infer CheckInferred extends TProperties> ? TElements<CheckInferred, Reversed, LeftRest, RightRest> : TExtendsFalse);
type TElementsLeft<Inferred extends TProperties, Reversed extends boolean, LeftRest extends TSchema[], Right extends TSchema, RightRest extends TSchema[], Inferable extends TInferable | undefined = TTryRestInferable<Right>> = (Inferable extends TInferable ? TInferTupleResult<Inferred, Inferable['name'], TApplyReverse<LeftRest, Reversed>, Inferable['type']> : LeftRest extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TElementsCompare<Inferred, Reversed, Head, Tail, Right, RightRest> : TExtendsFalse);
type TElementsRight<Inferred extends TProperties, Reversed extends boolean, LeftRest extends TSchema[], RightRest extends TSchema[]> = (RightRest extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TElementsLeft<Inferred, Reversed, LeftRest, Head, Tail> : LeftRest['length'] extends 0 ? TExtendsTrue<Inferred> : TExtendsFalse);
type TElements<Inferred extends TProperties, Reversed extends boolean, LeftRest extends TSchema[], RightRest extends TSchema[]> = TElementsRight<Inferred, Reversed, LeftRest, RightRest>;
type TExtendsTupleToTuple<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema[], InstantiatedRight extends TSchema[] = TInstantiateElements<Inferred, TState<[], []>, Right>, Reversed extends boolean = TReversed<InstantiatedRight>> = TElements<Inferred, Reversed, TApplyReverse<Left, Reversed>, TApplyReverse<InstantiatedRight, Reversed>>;
type TExtendsTupleToArrayReduce<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema> = (Left extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsLeft<Inferred, Head, Right> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsTupleToArrayReduce<Inferred, Tail, Right> : TExtendsFalse : TExtendsTrue<Inferred>);
type TExtendsTupleToArray<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema, Inferrable extends TInferable | undefined = TTryInferable<Right>> = (Inferrable extends TInferable ? TInferUnionResult<Inferred, Inferrable['name'], Left, Inferrable['type']> : TExtendsTupleToArrayReduce<Inferred, Left, Right>);
type TExtendsTuple<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema, InstantiatedLeft extends TSchema[] = TInstantiateElements<Inferred, TState<[], []>, Left>> = (Right extends TTuple<infer Types extends TSchema[]> ? TExtendsTupleToTuple<Inferred, InstantiatedLeft, Types> : Right extends TArray<infer Type extends TSchema> ? TExtendsTupleToArray<Inferred, InstantiatedLeft, Type> : TExtendsRight<Inferred, TTuple<InstantiatedLeft>, Right>);

type StaticUndefined = undefined;
/** Represents a Undefined type. */
interface TUndefined extends TSchema {
    '~kind': 'Undefined';
    type: 'undefined';
}
/** Creates a Undefined type. */
declare function Undefined(options?: TSchemaOptions): TUndefined;
/** Returns true if the given value is TUndefined. */
declare function IsUndefined(value: unknown): value is TUndefined;

type TExtendsUndefined<Inferred extends TProperties, Left extends TUndefined, Right extends TSchema> = (Right extends TVoid ? TExtendsTrue<Inferred> : Right extends TUndefined ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsUnionSome<Inferred extends TProperties, Type extends TSchema, UnionTypes extends TSchema[]> = (UnionTypes extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsLeft<Inferred, Type, Head> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsTrue<Inferred> : TExtendsUnionSome<Inferred, Type, Tail> : TExtendsFalse);
type TExtendsUnionLeft<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema[]> = (Left extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtendsUnionSome<Inferred, Head, Right> extends TExtendsTrueLike<infer Inferred extends TProperties> ? TExtendsUnionLeft<Inferred, Tail, Right> : TExtendsFalse : TExtendsTrue<Inferred>);
type TExtendsUnion<Inferred extends TProperties, Left extends TSchema[], Right extends TSchema, Inferrable extends TInferable | undefined = TTryInferable<Right>> = (Inferrable extends TInferable<infer Name extends string, infer Type extends TSchema> ? TInferUnionResult<Inferred, Name, Left, Type> : Right extends TUnion<infer Types extends TSchema[]> ? TExtendsUnionLeft<Inferred, Left, Types> : TExtendsUnionLeft<Inferred, Left, [Right]>);

type TExtendsUnknown<Inferred extends TProperties, Left extends TUnknown, Right extends TSchema> = (Right extends TInfer ? TExtendsRight<Inferred, Left, Right> : Right extends TAny ? TExtendsTrue<Inferred> : Right extends TUnknown ? TExtendsTrue<Inferred> : TExtendsFalse);

type TExtendsVoid<Inferred extends TProperties, Left extends TVoid, Right extends TSchema> = (Right extends TVoid ? TExtendsTrue<Inferred> : TExtendsRight<Inferred, Left, Right>);

type TExtendsLeft<Inferred extends TProperties, Left extends TSchema, Right extends TSchema> = (Left extends TAny ? TExtendsAny<Inferred, Left, Right> : Left extends TArray<infer Items extends TSchema> ? TExtendsArray<Inferred, Left, Items, Right> : Left extends TBigInt$1 ? TExtendsBigInt<Inferred, Left, Right> : Left extends TBoolean ? TExtendsBoolean<Inferred, Left, Right> : Left extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TExtendsConstructor<Inferred, Parameters, InstanceType, Right> : Left extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TExtendsDependent<Inferred, If, Then, Else, Right> : Left extends TEnum<infer Values extends TEnumValue[]> ? TExtendsEnum<Inferred, Values, Right> : Left extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TExtendsFunction<Inferred, Parameters, ReturnType, Right> : Left extends TInteger$1 ? TExtendsInteger<Inferred, Left, Right> : Left extends TIntersect<infer Types extends TSchema[]> ? TExtendsIntersect<Inferred, Types, Right> : Left extends TLiteral ? TExtendsLiteral<Inferred, Left, Right> : Left extends TNever ? TExtendsNever<Inferred, Left, Right> : Left extends TNull ? TExtendsNull<Inferred, Left, Right> : Left extends TNumber$1 ? TExtendsNumber<Inferred, Left, Right> : Left extends TObject<infer Properties extends TProperties> ? TExtendsObject<Inferred, Properties, Right> : Left extends TRecord<infer Pattern extends string, infer Value extends TSchema> ? TExtendsRecord<Inferred, Pattern, Value, Right> : Left extends TString$1 ? TExtendsString<Inferred, Left, Right> : Left extends TSymbol ? TExtendsSymbol<Inferred, Left, Right> : Left extends TTemplateLiteral<infer Pattern extends string> ? TExtendsTemplateLiteral<Inferred, Pattern, Right> : Left extends TTuple<infer Types extends TSchema[]> ? TExtendsTuple<Inferred, Types, Right> : Left extends TUndefined ? TExtendsUndefined<Inferred, Left, Right> : Left extends TUnion<infer Types extends TSchema[]> ? TExtendsUnion<Inferred, Types, Right> : Left extends TUnknown ? TExtendsUnknown<Inferred, Left, Right> : Left extends TVoid ? TExtendsVoid<Inferred, Left, Right> : TExtendsFalse);

type TInterfaceOperation<Heritage extends TSchema[], Properties extends TProperties, Result extends TSchema = TEvaluateIntersect<[...Heritage, TObject<Properties>]>> = Result;
type TInterfaceAction<Heritage extends TSchema[], Properties extends TProperties, Result extends TSchema = TCanInstantiate<Heritage> extends true ? TInterfaceOperation<Heritage, Properties> : TInterfaceDeferred<Heritage, Properties>> = Result;
type TInterfaceInstantiate<Context extends TProperties, State extends TState, Heritage extends TSchema[], Properties extends TProperties, InstantiatedHeritage extends TSchema[] = TInstantiateTypes<Context, State, Heritage>, InstantiatedProperties extends TProperties = TInstantiateProperties<Context, State, Properties>> = TInterfaceAction<InstantiatedHeritage, InstantiatedProperties>;

/** Creates a deferred Interface action. */
type TInterfaceDeferred<Heritage extends TSchema[] = TSchema[], Properties extends TProperties = TProperties> = (TDeferred<'Interface', [Heritage, Properties]>);
/** Creates an Interface using the given heritage and properties. */
type TInterface<Heritage extends TSchema[], Properties extends TProperties> = (TInterfaceAction<Heritage, Properties>);
/** Creates an Interface using the given heritage and properties. */
declare function Interface<Heritage extends TSchema[], Properties extends TProperties>(heritage: [...Heritage], properties: Properties, options?: TSchemaOptions): TInterface<Heritage, Properties>;

type TFromRef$3<Stack extends (keyof Context)[], Context extends TProperties, Ref extends (keyof Context)> = Ref extends Stack[number] ? true : TFromType$h<[...Stack, Ref], Context, Context[Ref]>;
type TFromProperties$2<Stack extends (keyof Context)[], Context extends TProperties, Properties extends TProperties, Types extends TSchema[] = TPropertyValues<Properties>> = TFromTypes$4<Stack, Context, Types>;
type TFromTypes$4<Stack extends (keyof Context)[], Context extends TProperties, Types extends TSchema[]> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromType$h<Stack, Context, Left> extends true ? true : TFromTypes$4<Stack, Context, Right> : false;
type TFromType$h<Stack extends (keyof Context)[], Context extends TProperties, Type extends TSchema> = (Type extends TRef<infer Ref extends string> ? TFromRef$3<Stack, Context, Ref> : Type extends TArray<infer Type extends TSchema> ? TFromType$h<Stack, Context, Type> : Type extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TFromTypes$4<Stack, Context, [...Parameters, InstanceType]> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TFromTypes$4<Stack, Context, [...Parameters, ReturnType]> : Type extends TInterfaceDeferred<TSchema[], infer Properties extends TProperties> ? TFromProperties$2<Stack, Context, Properties> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromTypes$4<Stack, Context, Types> : Type extends TObject<infer Properties extends TProperties> ? TFromProperties$2<Stack, Context, Properties> : Type extends TUnion<infer Types extends TSchema[]> ? TFromTypes$4<Stack, Context, Types> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTypes$4<Stack, Context, Types> : Type extends TRecord<string, infer Type extends TSchema> ? TFromType$h<Stack, Context, Type> : false);
/** Performs a cyclic check on the given type. Initial key stack can be empty, but faster if specified */
type TCyclicCheck<Stack extends (keyof Context)[], Context extends TProperties, Type extends TSchema, Result extends boolean = TFromType$h<Stack, Context, Type>> = Result;

type TResolveCandidateKeys<Context extends TProperties, Keys extends (keyof Context)[], Result extends (keyof Context)[] = []> = (Keys extends [infer Left extends keyof Context, ...infer Right extends (keyof Context)[]] ? TCyclicCheck<[Left], Context, Context[Left]> extends true ? TResolveCandidateKeys<Context, Right, [...Result, Left]> : TResolveCandidateKeys<Context, Right, Result> : Result);
/** Returns keys for context types that need to be transformed to TCyclic. */
type TCyclicCandidates<Context extends TProperties, Keys extends (keyof Context)[] = TPropertyKeys<Context>, Result extends (keyof Context)[] = TResolveCandidateKeys<Context, Keys>> = Result;

type TFromRef$2<Context extends TProperties, Ref extends string, Dependencies extends string[]> = Ref extends Dependencies[number] ? Dependencies : Ref extends keyof Context ? TFromType$g<Context, Context[Ref], [...Dependencies, Ref]> : TUnreachable;
type TFromProperties$1<Context extends TProperties, Properties extends TProperties, Dependencies extends string[], Types extends TSchema[] = TPropertyValues<Properties>> = TFromTypes$3<Context, Types, Dependencies>;
type TFromTypes$3<Context extends TProperties, Types extends TSchema[], Dependencies extends string[]> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromTypes$3<Context, Right, TFromType$g<Context, Left, Dependencies>> : Dependencies;
type TFromType$g<Context extends TProperties, Type extends TSchema, Result extends string[]> = (Type extends TRef<infer Ref extends string> ? TFromRef$2<Context, Ref, Result> : Type extends TArray<infer Type extends TSchema> ? TFromType$g<Context, Type, Result> : Type extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TFromTypes$3<Context, [...Parameters, InstanceType], Result> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TFromTypes$3<Context, [...Parameters, ReturnType], Result> : Type extends TInterfaceDeferred<TSchema[], infer Properties extends TProperties> ? TFromProperties$1<Context, Properties, Result> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromTypes$3<Context, Types, Result> : Type extends TObject<infer Properties extends TProperties> ? TFromProperties$1<Context, Properties, Result> : Type extends TUnion<infer Types extends TSchema[]> ? TFromTypes$3<Context, Types, Result> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTypes$3<Context, Types, Result> : Type extends TRecord<string, infer Type extends TSchema> ? TFromType$g<Context, Type, Result> : Result);
/** Returns dependent cyclic keys for the given type. This function is used to dead-type-eliminate (DTE) for initializing TCyclic types. */
type TCyclicDependencies<Context extends TProperties, Key extends string, Type extends TSchema, Result extends string[] = TFromType$g<Context, Type, [Key]>> = Result;

type TFromRef$1<_Ref extends string> = (TAny);
type TFromProperties<Properties extends TProperties, Result extends TProperties = {
    [Key in keyof Properties]: TFromType$f<Properties[Key]>;
}> = {
    [Key in keyof Result]: Result[Key];
};
type TFromTypes$2<Types extends TSchema[], Result extends TSchema[] = []> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromTypes$2<Right, [...Result, TFromType$f<Left>]> : Result;
type TFromType$f<Type extends TSchema> = (Type extends TRef<infer Ref extends string> ? TFromRef$1<Ref> : Type extends TArray<infer Type extends TSchema> ? TArray<TFromType$f<Type>> : Type extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TFunction<TFromTypes$2<Parameters>, TFromType$f<InstanceType>> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TFunction<TFromTypes$2<Parameters>, TFromType$f<ReturnType>> : Type extends TIntersect<infer Types extends TSchema[]> ? TIntersect<TFromTypes$2<Types>> : Type extends TObject<infer Properties extends TProperties> ? TObject<TFromProperties<Properties>> : Type extends TRecord<infer Pattern extends string, infer Value extends TSchema> ? TRecord<Pattern, TFromType$f<Value>> : Type extends TUnion<infer Types extends TSchema[]> ? TUnion<TFromTypes$2<Types>> : Type extends TTuple<infer Types extends TSchema[]> ? TTuple<TFromTypes$2<Types>> : Type);
type TCyclicAnyFromParameters<Defs extends TProperties, Ref extends string> = (Ref extends keyof Defs ? TFromType$f<Defs[Ref]> : TUnknown);
/** Transforms TCyclic TRef's into TAny's. This function is used prior to TExtends checks to enable cyclics to be structurally checked and terminated (with TAny) at first point of recursion, what would otherwise be a recursive TRef.*/
type TCyclicExtends<Type extends TCyclic, Result extends TSchema = TCyclicAnyFromParameters<Type['$defs'], Type['$ref']>> = Result;

type TCyclicInterface<Context extends TProperties, Heritage extends TSchema[], Properties extends TProperties, InstantiatedHeritage extends TSchema[] = TInstantiateTypes<Context, TState<[], []>, Heritage>, instantiatedProperties extends TProperties = TInstantiateProperties<{}, TState<[], []>, Properties>, EvaluatedInterface extends TSchema = TEvaluateIntersect<[...InstantiatedHeritage, TObject<instantiatedProperties>]>> = EvaluatedInterface;
type TCyclicDefinitions<Context extends TProperties, Dependencies extends string[], Result extends TProperties = {
    [Key in Extract<keyof Context, Dependencies[number]>]: Context[Key] extends TInterfaceDeferred<infer Heritage extends TSchema[], infer Properties extends TProperties> ? TCyclicInterface<Context, Heritage, Properties> : Context[Key];
}> = Result;
type TInstantiateCyclic<Context extends TProperties, Ref extends string, Type extends TSchema, Dependencies extends string[] = TCyclicDependencies<Context, Ref, Type>, Definitions extends TProperties = TCyclicDefinitions<Context, Dependencies>, Result extends TSchema = TCyclic<Definitions, Ref>> = Result;

type TResolve$1<Defs extends TProperties, Ref extends string> = (Ref extends keyof Defs ? Defs[Ref] extends TRef<infer Ref extends string> ? TResolve$1<Defs, Ref> : Defs[Ref] : TNever);
/** Returns the target Type from the Defs or Never if target is non-resolvable */
type TCyclicTarget<Defs extends TProperties, Ref extends string, Result extends TSchema = TResolve$1<Defs, Ref>> = Result;

type TCanonical<Type extends TSchema> = (Type extends TCyclic ? TCyclicExtends<Type> : Type extends TUnsafe ? TUnknown : Type);
/** Performs a structural extends check on left and right types and yields inferred types on right if specified. */
type TExtends<Inferred extends TProperties, Left extends TSchema, Right extends TSchema, CanonicalLeft extends TSchema = TCanonical<Left>, CanonicalRight extends TSchema = TCanonical<Right>> = TExtendsLeft<Inferred, CanonicalLeft, CanonicalRight>;
/** Performs a structural extends check on left and right types and yields inferred types on right if specified. */
declare function Extends<Inferred extends TProperties, Left extends TSchema, Right extends TSchema>(inferred: Inferred, left: Left, right: Right): TExtends<Inferred, Left, Right>;

type TExcludeType<Left extends TSchema, Right extends TSchema, Check extends TResult = TExtends<{}, Left, Right>, Result extends TSchema[] = Check extends TExtendsTrueLike ? [] : [Left]> = Result;
type TExcludeUnion<Left extends TSchema[], Right extends TSchema, Result extends TSchema[] = []> = (Left extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExcludeUnion<Tail, Right, [...Result, ...TExcludeType<Head, Right>]> : Result);
type TExcludeOperation<Left extends TSchema, Right extends TSchema, Evaluated extends TSchema = TEvaluateType<Left>, Canonical extends TSchema[] = Evaluated extends TUnion<infer Types extends TSchema[]> ? Types : [Evaluated], Remaining extends TSchema[] = TExcludeUnion<Canonical, Right>, Result extends TSchema = TEvaluateUnion<Remaining>> = Result;

type TEvaluateDependent<If extends TSchema, Then extends TSchema, Else extends TSchema, Intersected extends TSchema = TEvaluateIntersect<[If, Then]>, Excluded extends TSchema = TExcludeOperation<Else, If>, Result extends TSchema = TEvaluateUnion<[Intersected, Excluded]>> = Result;
type TEvaluateEnum<Values extends TEnumValue[], Result extends TSchema[] = []> = (Values extends [infer Left extends TEnumValue, ...infer Right extends TEnumValue[]] ? TEvaluateEnum<Right, [...Result, TLiteral<Left>]> : TEvaluateUnion<Result>);
type TEvaluateIntersect<Types extends TSchema[], Distribution extends TSchema[] = TDistribute$1<Types>, Broadend extends TSchema[] = TBroaden<Distribution>, Result extends TSchema = TEvaluateUnion<Broadend>> = Result;
type TEvaluateTemplateLiteral<Pattern extends string, Evaluated extends TSchema = TTemplateLiteralDecode<Pattern>, Result extends TSchema = TEvaluateType<Evaluated>> = Result;
type TEvaluateUnion<Types extends TSchema[], Broadend extends TSchema[] = TBroaden<Types>, Result extends TSchema = TEvaluateUnionFast<Broadend>> = Result;
type TEvaluateType<Type extends TSchema, Result extends TSchema = (Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TEvaluateDependent<If, Then, Else> : Type extends TEnum<infer Values extends TEnumValue[]> ? TEvaluateEnum<Values> : Type extends TIntersect<infer Types extends TSchema[]> ? TEvaluateIntersect<Types> : Type extends TTemplateLiteral<infer Pattern extends string> ? TEvaluateTemplateLiteral<Pattern> : Type extends TUnion<infer Types extends TSchema[]> ? TEvaluateUnion<Types> : Type)> = Result;
type TEvaluateUnionFast<Types extends TSchema[], Result extends TSchema = (Types extends [infer Type extends TSchema] ? Type : Types extends [] ? TNever : TUnion<Types>)> = Result;

type TJoinString<Input extends string[], Result extends string = ''> = (Input extends [infer Left extends string, ...infer Right extends string[]] ? Result extends '' ? TJoinString<Right, Left> : TJoinString<Right, `${Result}|${Left}`> : Result);
type TUnwrapTemplateLiteralPattern<Pattern extends string> = (Pattern extends `^${infer Pattern extends string}$` ? Pattern : never);
type TEncodeLiteral<Value extends TLiteralValue, Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${Value}`>);
type TEncodeBigInt<Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${typeof BigIntPattern}`>);
type TEncodeInteger<Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${typeof IntegerPattern}`>);
type TEncodeNumber<Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${typeof NumberPattern}`>);
type TEncodeBoolean<Right extends TSchema[], Pattern extends string> = (TEncodeType<TUnion<[TLiteral<'false'>, TLiteral<'true'>]>, Right, Pattern>);
type TEncodeString<Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${typeof StringPattern}`>);
type TEncodeTemplateLiteral<TemplatePattern extends string, Right extends TSchema[], Pattern extends string> = (TEncodeTypes<Right, `${Pattern}${TUnwrapTemplateLiteralPattern<TemplatePattern>}`>);
type TEncodeTemplateLiteralDeferred<Types extends TSchema[], Right extends TSchema[], Pattern extends string, TemplateLiteral extends TSchema = TTemplateLiteralAction<Types>, Result extends TSchema = TEncodeType<TemplateLiteral, Right, Pattern>> = Result;
type TEncodeEnum<Values extends TEnumValue[], Right extends TSchema[], Pattern extends string, Evaluated extends TSchema = TEvaluateEnum<Values>> = TEncodeType<Evaluated, Right, Pattern>;
type TEncodeUnion<Types extends TSchema[], Right extends TSchema[], Pattern extends string, Result extends string[] = []> = Types extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TEncodeUnion<Tail, Right, Pattern, [...Result, TEncodeType<Head, [], ''>]> : TEncodeTypes<Right, `${Pattern}(${TJoinString<Result>})`>;
type TEncodeType<Type extends TSchema, Right extends TSchema[], Pattern extends string> = (Type extends TEnum<infer Values extends TEnumValue[]> ? TEncodeEnum<Values, Right, Pattern> : Type extends TInteger$1 ? TEncodeInteger<Right, Pattern> : Type extends TLiteral<infer Value extends TLiteralValue> ? TEncodeLiteral<Value, Right, Pattern> : Type extends TBigInt$1 ? TEncodeBigInt<Right, Pattern> : Type extends TBoolean ? TEncodeBoolean<Right, Pattern> : Type extends TNumber$1 ? TEncodeNumber<Right, Pattern> : Type extends TString$1 ? TEncodeString<Right, Pattern> : Type extends TTemplateLiteral<infer TemplatePattern extends string> ? TEncodeTemplateLiteral<TemplatePattern, Right, Pattern> : Type extends TTemplateLiteralDeferred<infer Types extends TSchema[]> ? TEncodeTemplateLiteralDeferred<Types, Right, Pattern> : Type extends TUnion<infer Types extends TSchema[]> ? TEncodeUnion<Types, Right, Pattern> : typeof NeverPattern);
type TEncodeTypes<Types extends TSchema[], Pattern extends string> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TEncodeType<Left, Right, Pattern> : Pattern);
type TEncodePattern<Types extends TSchema[], Encoded extends string = TEncodeTypes<Types, ''>, Result extends string = `^${Encoded}$`> = Result;
/** Encodes a TemplateLiteral type sequence into a TemplateLiteral */
type TTemplateLiteralEncode<Types extends TSchema[], Pattern extends string = TEncodePattern<Types>, Result extends TSchema = TTemplateLiteral<Pattern>> = Result;

type TTemplateLiteralAction<Types extends TSchema[], Result extends TSchema = TCanInstantiate<Types> extends true ? TTemplateLiteralEncode<Types> : TTemplateLiteralDeferred<Types>> = Result;
type TTemplateLiteralInstantiate<Context extends TProperties, State extends TState, Types extends TSchema[], InstantiatedTypes extends TSchema[] = TInstantiateTypes<Context, State, Types>> = TTemplateLiteralAction<InstantiatedTypes>;

type StaticTemplateLiteral<Pattern extends string> = (TTemplateLiteralStatic<Pattern>);
/** Represents a TemplateLiteral type. */
interface TTemplateLiteral<Pattern extends string = string> extends TSchema {
    '~kind': 'TemplateLiteral';
    type: 'string';
    pattern: Pattern;
}
/** Creates a deferred TemplateLiteral action. */
type TTemplateLiteralDeferred<Types extends TSchema[] = TSchema[]> = (TDeferred<'TemplateLiteral', [Types]>);
type TTemplateLiteralFromTypes<Types extends TSchema[], Result extends TSchema = TTemplateLiteralAction<Types>> = Result;
type TTemplateLiteralFromString<Template extends string, Types extends TSchema[] = TParseTemplateIntoTypes<Template>, Result extends TSchema = TTemplateLiteralFromTypes<Types>> = Result;
/** Creates a TemplateLiteral type. */
declare function TemplateLiteral<Template extends string>(template: Template, options?: TSchemaOptions): TTemplateLiteralFromString<Template>;
/** Creates a TemplateLiteral type. */
declare function TemplateLiteral<Types extends TSchema[]>(types: [...Types], options?: TSchemaOptions): TTemplateLiteralFromTypes<Types>;
/** Returns true if the given value is TTemplateLiteral. */
declare function IsTemplateLiteral(value: unknown): value is TTemplateLiteral;

type TFromLiteral$4<_Value extends TLiteralValue> = true;
type TFromTypesReduce<Types extends TSchema[]> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromType$e<Left> extends true ? TFromTypesReduce<Right> : false : true);
type TFromTypes$1<Types extends TSchema[], Result extends boolean = Types extends [] ? false : TFromTypesReduce<Types>> = Result;
type TFromType$e<Type extends TSchema> = Type extends TUnion<infer Types extends TSchema[]> ? TFromTypes$1<Types> : Type extends TLiteral<infer Value extends TLiteralValue> ? TFromLiteral$4<Value> : false;
/** Returns true if the given TemplateLiteral types yields a finite variant set */
type TIsTemplateLiteralFinite<Types extends TSchema[], Result extends boolean = TFromTypes$1<Types>> = Result;

type TFromLiteralPush<Variants extends string[], Value extends TLiteralValue, Result extends string[] = []> = Variants extends [infer Left extends string, ...infer Right extends string[]] ? TFromLiteralPush<Right, Value, [...Result, `${Left}${Value}`]> : Result;
type TFromLiteral$3<Variants extends string[], Value extends TLiteralValue> = Variants extends [] ? [`${Value}`] : TFromLiteralPush<Variants, Value>;
type TFromUnion$7<Variants extends string[], Types extends TSchema[], Result extends string[] = []> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$7<Variants, Right, [...Result, ...TFromType$d<Variants, Left>]> : Result;
type TFromType$d<Variants extends string[], Type extends TSchema, Result extends string[] = (Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$7<Variants, Types> : Type extends TLiteral<infer Value extends TLiteralValue> ? TFromLiteral$3<Variants, Value> : TUnreachable)> = Result;
type TDecodeFromSpan<Variants extends string[], Types extends TSchema[]> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TDecodeFromSpan<TFromType$d<Variants, Left>, Right> : Variants;
type TVariantsToLiterals<Variants extends string[], Result extends TSchema[] = []> = Variants extends [infer Left extends string, ...infer Right extends string[]] ? TVariantsToLiterals<Right, [...Result, TLiteral<Left>]> : Result;
type TDecodeTypesAsUnion<Types extends TSchema[], Variants extends string[] = TDecodeFromSpan<[], Types>, Literals extends TSchema[] = TVariantsToLiterals<Variants>, Result extends TSchema = TUnion<Literals>> = Result;
type TDecodeTypes<Types extends TSchema[], Result extends TSchema = (Types extends [] ? TUnreachable : Types extends [infer Type extends TLiteral] ? Type : TDecodeTypesAsUnion<Types>)> = Result;
/** Decodes a TemplateLiteral into a Type. */
type TTemplateLiteralDecodeUnsafe<Pattern extends string, Types extends TSchema[] = TParsePatternIntoTypes<Pattern>, Result extends TSchema = (Types extends [] ? TString$1 : TIsTemplateLiteralFinite<Types> extends true ? TDecodeTypes<Types> : TTemplateLiteral<Pattern>)> = Result;
/** Decodes a TemplateLiteral pattern but returns TString if the pattern in non-finite. */
type TTemplateLiteralDecode<Pattern extends string, Decoded extends TSchema = TTemplateLiteralDecodeUnsafe<Pattern>, Result extends TSchema = Decoded extends TTemplateLiteral ? TString$1 : Decoded> = Result;

type TFromAnyKey<Value extends TSchema, Result extends TSchema = TRecord<typeof StringKey, Value>> = Result;

type TFromBooleanKey<Value extends TSchema, Result extends TSchema = TObject<{
    true: Value;
    false: Value;
}>> = Result;

type TFromEnumKey<Values extends TEnumValue[], Value extends TSchema, UnionKey extends TSchema = TEvaluateEnum<Values>, Result extends TSchema = TFromKey<UnionKey, Value>> = Result;

type TFromIntegerKey<_Key extends TInteger$1, Value extends TSchema, Result extends TSchema = TRecord<typeof IntegerKey, Value>> = Result;

type TFromIntersectKey<Types extends TSchema[], Value extends TSchema, EvaluatedKey extends TSchema = TEvaluateIntersect<Types>, Result extends TSchema = TFromKey<EvaluatedKey, Value>> = Result;

type TFromLiteralKey<Key extends TLiteralValue, Value extends TSchema, Result extends TSchema = (Key extends string | number ? TObject<{
    [_ in Key]: Value;
}> : Key extends false ? TObject<{
    false: Value;
}> : Key extends true ? TObject<{
    true: Value;
}> : TObject<{}>)> = Result;

type TFromNumberKey<Key extends TNumber$1, Value extends TSchema, Result extends TSchema = TRecord<typeof NumberKey, Value>> = Result;

type TFromStringKey<_Key extends TSchema, Value extends TSchema, Result extends TSchema = TRecord<typeof StringKey, Value>> = Result;

type TFromTemplateKey<Pattern extends string, Value extends TSchema, Types extends TSchema[] = TParsePatternIntoTypes<Pattern>, Finite extends boolean = TIsTemplateLiteralFinite<Types>, Result extends TSchema = Finite extends true ? TFromKey<TEvaluateTemplateLiteral<Pattern>, Value> : TRecord<Pattern, Value>> = Result;

type TFlattenType<Type extends TSchema, Result extends TSchema[] = Type extends TUnion<infer Types extends TSchema[]> ? TFlatten<Types> : [Type]> = Result;
type TFlatten<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFlatten<Right, [...Result, ...TFlattenType<Left>]> : Result);

type TStringOrNumberCheck<Types extends TSchema[]> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? Left extends TString$1 | TNumber$1 | TInteger$1 ? true : TStringOrNumberCheck<Right> : false);
type TTryBuildRecord<Types extends TSchema[], Value extends TSchema, Result extends TSchema | undefined = (TStringOrNumberCheck<Types> extends true ? TRecord<typeof StringKey, Value> : undefined)> = Result;
type TCreateProperties<Variants extends TSchema[], Value extends TSchema, Result extends TProperties = {}> = (Variants extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? Left extends TLiteral<string | number> ? TCreateProperties<Right, Value, Result & {
    [_ in Left['const']]: Value;
}> : TCreateProperties<Right, Value, Result> : {
    [Key in keyof Result]: Result[Key];
});
type TCreateObject<Variants extends TSchema[], Value extends TSchema, Properties extends TProperties = TCreateProperties<Variants, Value>, Result extends TSchema = TObject<Properties>> = Result;
type TFromUnionKey<Types extends TSchema[], Value extends TSchema, Flattened extends TSchema[] = TFlatten<Types>, Record extends TSchema | undefined = TTryBuildRecord<Flattened, Value>, Result extends TSchema = (Record extends TSchema ? Record : TCreateObject<Flattened, Value>)> = Result;

type TFromKey<Key extends TSchema, Value extends TSchema, Result extends TSchema = (Key extends TAny ? TFromAnyKey<Value> : Key extends TBoolean ? TFromBooleanKey<Value> : Key extends TEnum<infer Values extends TEnumValue[]> ? TFromEnumKey<Values, Value> : Key extends TInteger$1 ? TFromIntegerKey<Key, Value> : Key extends TIntersect<infer Types extends TSchema[]> ? TFromIntersectKey<Types, Value> : Key extends TLiteral<infer LiteralValue extends TLiteralValue> ? TFromLiteralKey<LiteralValue, Value> : Key extends TNumber$1 ? TFromNumberKey<Key, Value> : Key extends TString$1 ? TFromStringKey<Key, Value> : Key extends TTemplateLiteral<infer Pattern extends string> ? TFromTemplateKey<Pattern, Value> : Key extends TUnion<infer Types extends TSchema[]> ? TFromUnionKey<Types, Value> : TObject<{}>)> = Result;

type TRecordAction<Key extends TSchema, Value extends TSchema, Result extends TSchema = TCanInstantiate<[Key]> extends true ? TFromKey<Key, Value> : TRecordDeferred<Key, Value>> = Result;
type TRecordInstantiate<Context extends TProperties, State extends TState, Key extends TSchema, Value extends TSchema, InstantiatedKey extends TSchema = TInstantiateType<Context, State, Key>, InstantiatedValue extends TSchema = TInstantiateType<Context, State, Value>> = TRecordAction<InstantiatedKey, InstantiatedValue>;

type StaticPropertyKey<Key extends string, Result extends PropertyKey = (Key extends TStringKey ? string : Key extends TIntegerKey ? number : Key extends TNumberKey ? number : Key extends `^${string}$` ? TTemplateLiteralStatic<Key> : string)> = Result;
type StaticRecord<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Key extends string, Value extends TSchema, StaticKey extends PropertyKey = StaticPropertyKey<Key>, StaticValue extends unknown = StaticType<Direction, Context, This, Value>, Result extends Record$1<PropertyKey, unknown> = Record$1<StaticKey, StaticValue>> = Result;
type TStringKey = typeof StringKey;
type TIntegerKey = typeof IntegerKey;
type TNumberKey = typeof NumberKey;
declare const IntegerKey = "^-?(?:0|[1-9][0-9]*)$";
declare const NumberKey = "^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$";
declare const StringKey = "^.*$";
interface TRecord<Key extends string = string, Value extends TSchema = TSchema> extends TSchema {
    '~kind': 'Record';
    type: 'object';
    patternProperties: {
        [_ in Key]: Value;
    };
}
/** Represents a deferred Record action. */
type TRecordDeferred<Key extends TSchema = TSchema, Value extends TSchema = TSchema> = (TDeferred<'Record', [Key, Value]>);
/** Creates a Record type. */
declare function Record$1<Key extends TSchema, Value extends TSchema>(key: Key, value: Value, options?: TObjectOptions): TRecordAction<Key, Value>;
/** Transforms a Record Pattern to a Type */
type TRecordPatternToType<Pattern extends string, Result extends TSchema = (Pattern extends typeof StringKey ? TString$1 : Pattern extends typeof IntegerKey ? TInteger$1 : Pattern extends typeof NumberKey ? TNumber$1 : TTemplateLiteralDecodeUnsafe<Pattern>)> = Result;
/** Extracts the Pattern from a Record type */
type TRecordPattern<Type extends TRecord, Result extends string = Extract<keyof Type['patternProperties'], string>> = Result;
/** Extracts the Pattern from a Record type */
declare function RecordPattern<Type extends TRecord>(type: Type): TRecordPattern<Type>;
/** Extracts the Key from a Record type */
type TRecordKey<Type extends TRecord, Pattern extends string = TRecordPattern<Type>, Result extends TSchema = TRecordPatternToType<Pattern>> = Result;
/** Extracts the Key from a Record type */
declare function RecordKey<Type extends TRecord>(type: Type): TRecordKey<Type>;
/** Extracts the Value from a Record type */
type TRecordValue<Type extends TRecord, Result extends TSchema = Type['patternProperties'][TRecordPattern<Type>]> = Result;
/** Extracts the Value from a Record type */
declare function RecordValue<Type extends TRecord>(type: Type): TRecordValue<Type>;
declare function IsRecord(value: unknown): value is TRecord;

type StaticThis<Direction extends StaticDirection, Context extends TProperties, This extends TProperties> = (StaticType<Direction, Context, This, TObject<This>>);
/** Represents a This type. */
interface TThis extends TSchema {
    '~kind': 'This';
    $ref: '#';
}
/** Creates a This type. */
declare function This(options?: TSchemaOptions): TThis;
/** Returns true if the given value is TThis. */
declare function IsThis(value: unknown): value is TThis;

declare const CompareResultEqual = 0;
declare const CompareResultDisjoint = 1;
declare const CompareResultLeftInside = 2;
declare const CompareResultRightInside = 3;
type TCompareResult = (typeof CompareResultEqual | typeof CompareResultDisjoint | typeof CompareResultLeftInside | typeof CompareResultRightInside);
/** Compares left and right types and determines their set relationship */
type TCompare<Left extends TSchema, Right extends TSchema, Extends extends [TResult, TResult] = [TExtends<{}, Left, Right>, TExtends<{}, Right, Left>]> = (Extends extends [TExtendsTrueLike, TExtendsTrueLike] ? typeof CompareResultEqual : Extends extends [TExtendsTrueLike, TExtendsFalse] ? typeof CompareResultLeftInside : Extends extends [TExtendsFalse, TExtendsTrueLike] ? typeof CompareResultRightInside : typeof CompareResultDisjoint);

type TBroadenFilter<Type extends TSchema, Types extends TSchema[], Result extends TSchema[] = [], All extends TSchema[] = Types> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TCompare<Type, Left> extends typeof CompareResultLeftInside | typeof CompareResultEqual ? All : TCompare<Type, Left> extends typeof CompareResultDisjoint ? TBroadenFilter<Type, Right, [...Result, Left], All> : TBroadenFilter<Type, Right, Result, All> : [...Result, Type]);
type TBroadenType<Type extends TSchema, Types extends TSchema[], Result extends TSchema[], Evaluated extends TSchema = TEvaluateType<Type>> = (Evaluated extends TAny ? [Evaluated] : Evaluated extends TUnknown ? [Evaluated] : Evaluated extends TNever ? TBroadenTypes<Types, Result> : Evaluated extends TObject ? TBroadenTypes<Types, [...Result, Evaluated]> : TBroadenTypes<Types, TBroadenFilter<Evaluated, Result>>);
type TBroadenTypes<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TBroadenType<Left, Right, Result> : Result);
type TBroaden<Types extends TSchema[], Broadened extends TSchema[] = TBroadenTypes<Types>, Flattened extends TSchema[] = TFlatten<Broadened>> = Flattened;

type TEvaluateAction<Type extends TSchema, Result extends TSchema = TEvaluateType<Type>> = Result;
type TEvaluateInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TEvaluateAction<InstantiatedType>;

type TCollectDistributionNames<Expression extends TSchema, Result extends string[] = []> = (Expression extends TDeferred<'Conditional', [infer Left extends TSchema, infer _Right extends TSchema, infer True extends TSchema, infer False extends TSchema]> ? Left extends TRef ? TCollectDistributionNames<True, TCollectDistributionNames<False, [...Result, Left['$ref']]>> : TCollectDistributionNames<True, TCollectDistributionNames<False, Result>> : Expression extends TDeferred<'Mapped', [infer _Identifier extends TSchema, infer Type extends TSchema, infer _As extends TSchema, infer _Property extends TSchema]> ? (Type extends TDeferred<'KeyOf', [infer Ref extends TRef]> ? [...Result, Ref['$ref']] : Result) : Result);
type TBuildDistributionArray<Parameters extends TParameter$1[], Names extends string[], Result extends boolean[] = []> = (Parameters extends [infer Left extends TParameter$1, ...infer Right extends TParameter$1[]] ? Left['name'] extends Names[number] ? TBuildDistributionArray<Right, Names, [...Result, true]> : TBuildDistributionArray<Right, Names, [...Result, false]> : Result);
type TZipDistributionArray<Arguments extends TSchema[], DistributionArray extends boolean[], Result extends [boolean, TSchema][] = []> = (Arguments extends [infer ArgumentLeft extends TSchema, ...infer ArgumentRight extends TSchema[]] ? DistributionArray extends [infer BooleanLeft extends boolean, ...infer BooleanRight extends boolean[]] ? TZipDistributionArray<ArgumentRight, BooleanRight, [...Result, [BooleanLeft, ArgumentLeft]]> : Result : Result);
type TCanonicalArgument<Type extends TSchema> = (Type extends TTemplateLiteral<infer Pattern extends string> ? TEvaluateTemplateLiteral<Pattern> : Type extends TEnum<infer Values extends TEnumValue[]> ? TEvaluateEnum<Values> : Type);
type TExpand<Argument extends TSchema, CanonicalArgument extends TSchema = TCanonicalArgument<Argument>> = (CanonicalArgument extends TUnion<infer Types extends TSchema[]> ? [...Types] : [CanonicalArgument]);
type TAppend<Current extends TSchema[][], Type extends TSchema, Result extends TSchema[][] = []> = (Current extends [infer Left extends TSchema[], ...infer Right extends TSchema[][]] ? TAppend<Right, Type, [...Result, [...Left, Type]]> : Result);
type TCross<Current extends TSchema[][], Variants extends TSchema[], Result extends TSchema[][] = []> = (Variants extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TCross<Current, Right, [...Result, ...TAppend<Current, Left>]> : Result);
type TDistribute<ZippedArguments extends [boolean, TSchema][], Result extends TSchema[][] = [[]]> = (ZippedArguments extends [infer Left extends [boolean, TSchema], ...infer Right extends [boolean, TSchema][]] ? Left[0] extends true ? TDistribute<Right, TCross<Result, TExpand<Left[1]>>> : TDistribute<Right, TCross<Result, [Left[1]]>> : Result);
type TDistributeArguments<Parameters extends TParameter$1[], Arguments extends TSchema[], Expression extends TSchema, DistributionNames extends string[] = TCollectDistributionNames<Expression>, DistributionArray extends boolean[] = TBuildDistributionArray<Parameters, DistributionNames>, ZippedArguments extends [boolean, TSchema][] = TZipDistributionArray<Arguments, DistributionArray>, Result extends TSchema[][] = (Expression extends TDeferred<'Conditional', TSchema[]> ? TDistribute<ZippedArguments> : Expression extends TDeferred<'Mapped', TSchema[]> ? TDistribute<ZippedArguments> : [Arguments])> = Result;

type TFromNotResolvable = ([
    '(not-resolvable)',
    TNever
]);
type TFromNotGeneric = ([
    '(not-generic)',
    TNever
]);
type TFromGeneric<Name extends string, Parameters extends TParameter$1[], Expression extends TSchema> = ([
    Name,
    TGeneric<Parameters, Expression>
]);
type TFromRef<Context extends TProperties, Ref extends string, Arguments extends TSchema[]> = (Ref extends keyof Context ? TFromType$c<Context, Ref, Context[Ref], Arguments> : TFromNotResolvable);
type TFromType$c<Context extends TProperties, Name extends string, Type extends TSchema, Arguments extends TSchema[]> = (Type extends TGeneric<infer Parameters extends TParameter$1[], infer Expression extends TSchema> ? TFromGeneric<Name, Parameters, Expression> : Type extends TRef<infer Ref extends string> ? TFromRef<Context, Ref, Arguments> : TFromNotGeneric);
/** Resolves a named generic target from the context, or returns TNever if it cannot be resolved or is not generic. */
type TResolveTarget<Context extends TProperties, Target extends TSchema, Arguments extends TSchema[], Result extends [string, TSchema] = TFromType$c<Context, '(anonymous)', Target, Arguments>> = Result;

type TBindArgument<Context extends TProperties, State extends TState, Name extends string, Extends extends TSchema, Type extends TSchema, InstantiatedArgument extends TSchema = TInstantiateType<Context, State, Type>> = TAssign<Context, {
    [_ in Name]: InstantiatedArgument;
}>;
type TBindArguments<Context extends TProperties, State extends TState, ParameterLeft extends TParameter$1, ParameterRight extends TParameter$1[], Arguments extends TSchema[], InstantiatedExtends extends TSchema = TInstantiateType<Context, TState<State['callstack'], []>, ParameterLeft['extends']>, InstantiatedEquals extends TSchema = TInstantiateType<Context, TState<State['callstack'], []>, ParameterLeft['equals']>> = (Arguments extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TBindParameters<TBindArgument<Context, State, ParameterLeft['name'], InstantiatedExtends, Left>, State, ParameterRight, Right> : TBindParameters<TBindArgument<Context, State, ParameterLeft['name'], InstantiatedExtends, InstantiatedEquals>, State, ParameterRight, []>);
type TBindParameters<Context extends TProperties, State extends TState, Parameters extends TParameter$1[], Arguments extends TSchema[]> = (Parameters extends [infer Left extends TParameter$1, ...infer Right extends TParameter$1[]] ? TBindArguments<Context, State, Left, Right, Arguments> : Context);
type TResolveArgumentsContext<Context extends TProperties, State extends TState, Parameters extends TParameter$1[], Arguments extends TSchema[], Result extends TProperties = TBindParameters<Context, State, Parameters, Arguments>> = Result;

type TPeek<State extends TState, Result extends string = State['callstack'] extends [...infer _ extends string[], infer Top extends string] ? Top : ''> = Result;
type TIsTailReturn<State extends TState, Name extends string, Result extends boolean = TPeek<State> extends Name ? true : false> = Result;
type TIsTailCall<ReturnType extends TSchema, Name extends string, Result extends boolean = ReturnType extends TCall<TRef> ? Name extends ReturnType['target']['$ref'] ? true : false : false> = Result;
type TCallDispatch<Context extends TProperties, State extends TState, Target extends TRef, Parameters extends TParameter$1[], Expression extends TSchema, Arguments extends TSchema[], ArgumentsContext extends TProperties = TResolveArgumentsContext<Context, State, Parameters, Arguments>, ReturnType extends TSchema = TInstantiateType<ArgumentsContext, TState<[...State['callstack'], Target['$ref']], State['visited']>, Expression>, TailArguments extends TSchema[] = ReturnType extends TCall<TSchema, infer Arguments extends TSchema[]> ? TInstantiateTypes<ArgumentsContext, TState<[], []>, Arguments> : []> = TIsTailCall<ReturnType, Target['$ref']> extends true ? TCallDispatch<Context, TState<[], []>, Target, Parameters, Expression, TailArguments> : TInstantiateType<ArgumentsContext, TState<[], []>, ReturnType>;
type TCallDistributed<Context extends TProperties, State extends TState, Target extends TRef, Parameters extends TParameter$1[], Expression extends TSchema, DistributedArguments extends TSchema[][], Result extends TSchema[] = []> = (DistributedArguments extends [infer Arguments extends TSchema[], ...infer DistributedArguments extends TSchema[][]] ? TCallDispatch<Context, State, Target, Parameters, Expression, Arguments> extends infer ReturnType extends TSchema ? TCallDistributed<Context, State, Target, Parameters, Expression, DistributedArguments, [...Result, ReturnType]> : never : Result);
type TCallImmediate<Context extends TProperties, State extends TState, Target extends TRef, Parameters extends TParameter$1[], Expression extends TSchema, InstantiatedArguments extends TSchema[], DistributedArguments extends TSchema[][] = TDistributeArguments<Parameters, InstantiatedArguments, Expression>, ReturnTypes extends TSchema[] = TCallDistributed<Context, State, Target, Parameters, Expression, DistributedArguments>, Result extends TSchema = ReturnTypes['length'] extends 1 ? ReturnTypes[0] : TEvaluateUnion<ReturnTypes>> = Result;
type TCallInstantiate<Context extends TProperties, State extends TState, Target extends TSchema, Arguments extends TSchema[], InstantiatedArguments extends TSchema[] = TInstantiateTypes<Context, State, Arguments>, Resolved extends [string, TSchema] = TResolveTarget<Context, Target, Arguments>, Name extends string = Resolved[0], Type extends TSchema = Resolved[1], Result extends TSchema = (Type extends TGeneric<infer Parameters extends TParameter$1[], infer Expression extends TSchema> ? TIsTailReturn<State, Name> extends true ? TCallConstruct<TRef<Name>, InstantiatedArguments> : TCallImmediate<Context, State, TRef<Name>, Parameters, Expression, InstantiatedArguments> : TCallConstruct<Target, InstantiatedArguments>)> = Result;

/** Represents a deferred generic Call */
interface TCall<Target extends TSchema = TSchema, Arguments extends TSchema[] = TSchema[]> extends TSchema {
    '~kind': 'Call';
    type: 'call';
    target: Target;
    arguments: Arguments;
}
type TCallConstruct<Target extends TSchema, Arguments extends TSchema[], Result extends TSchema = TCall<Target, Arguments>> = Result;
/** Creates a Call type. */
declare function Call<Target extends TSchema, Arguments extends TSchema[]>(target: Target, arguments_: [...Arguments]): TCallInstantiate<{}, TState<[], []>, Target, Arguments>;
/** Returns true if the given type is a TCall. */
declare function IsCall(value: unknown): value is TCall;

type TRemoveImmutableOperation<Type extends TSchema, Result extends TSchema = Type extends TImmutable<infer Type extends TSchema> ? TRemoveImmutableOperation<Type> : Type> = Result;
type TRemoveImmutableAction<Type extends TSchema, Result extends TSchema = TRemoveImmutableOperation<Type>> = Result;
type TRemoveImmutableInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TRemoveImmutableAction<InstantiateType>;

interface TMappingType {
    input: string;
    output: string;
}
type TApplyMapping<Mapping extends TMappingType, Value extends string> = ((Mapping & {
    input: Value;
})['output']);

type TFromLiteral$2<Mapping extends TMappingType, Value extends TLiteralValue> = (Value extends string ? TLiteral<TApplyMapping<Mapping, Value>> : TLiteral<Value>);

type TFromTemplateLiteral$2<Mapping extends TMappingType, Pattern extends string, Evaluated extends TSchema = TEvaluateTemplateLiteral<Pattern>, Result extends TSchema = TFromType$b<Mapping, Evaluated>> = Result;

type TFromUnion$6<Mapping extends TMappingType, Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$6<Mapping, Right, [...Result, TFromType$b<Mapping, Left>]> : TUnion<Result>);

type TFromType$b<Mapping extends TMappingType, Type extends TSchema> = (Type extends TLiteral<infer Value extends TLiteralValue> ? TFromLiteral$2<Mapping, Value> : Type extends TTemplateLiteral<infer Pattern extends string> ? TFromTemplateLiteral$2<Mapping, Pattern> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$6<Mapping, Types> : Type);

/** Creates a deferred Capitalize action. */
type TCapitalizeDeferred<Type extends TSchema> = (TDeferred<'Capitalize', [Type]>);
/** Applies a Capitalize action to the given type. */
type TCapitalize<Type extends TSchema> = (TCapitalizeAction<Type>);
/** Applies a Capitalize action to the given type. */
declare function Capitalize$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TCapitalize<Type>;

/** Creates a deferred Lowercase action. */
type TLowercaseDeferred<Type extends TSchema> = (TDeferred<'Lowercase', [Type]>);
/** Applies a Lowercase action to the given type. */
type TLowercase<Type extends TSchema> = (TLowercaseAction<Type>);
/** Applies a Lowercase action to the given type. */
declare function Lowercase$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TLowercase<Type>;

/** Creates a deferred Uncapitalize action. */
type TUncapitalizeDeferred<Type extends TSchema> = (TDeferred<'Uncapitalize', [Type]>);
/** Applies a Uncapitalize action to the given type. */
type TUncapitalize<Type extends TSchema> = (TUncapitalizeAction<Type>);
/** Applies a Uncapitalize action to the given type. */
declare function Uncapitalize$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TUncapitalize<Type>;

/** Creates a deferred Uppercase action. */
type TUppercaseDeferred<Type extends TSchema> = (TDeferred<'Uppercase', [Type]>);
/** Applies a Uppercase action to the given type. */
type TUppercase<Type extends TSchema> = (TUppercaseAction<Type>);
/** Applies a Uppercase action to the given type. */
declare function Uppercase$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TUppercase<Type>;

interface TCapitalizeMapping extends TMappingType {
    output: Capitalize<this['input']>;
}
interface TLowercaseMapping extends TMappingType {
    output: Lowercase<this['input']>;
}
interface TUncapitalizeMapping extends TMappingType {
    output: Uncapitalize<this['input']>;
}
interface TUppercaseMapping extends TMappingType {
    output: Uppercase<this['input']>;
}
type TCapitalizeAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$b<TCapitalizeMapping, Type> : TCapitalizeDeferred<Type>> = Result;
type TLowercaseAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$b<TLowercaseMapping, Type> : TLowercaseDeferred<Type>> = Result;
type TUncapitalizeAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$b<TUncapitalizeMapping, Type> : TUncapitalizeDeferred<Type>> = Result;
type TUppercaseAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$b<TUppercaseMapping, Type> : TUppercaseDeferred<Type>> = Result;
type TCapitalizeInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TCapitalizeAction<InstantiatedType>;
type TLowercaseInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TLowercaseAction<InstantiatedType>;
type TUncapitalizeInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TUncapitalizeAction<InstantiatedType>;
type TUppercaseInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TUppercaseAction<InstantiatedType>;

/** Creates a deferred Conditional action. */
type TConditionalDeferred<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = (TDeferred<'Conditional', [Left, Right, True, False]>);
/** Applies a Conditional action to the given types. */
type TConditional<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = (TConditionalAction<{}, TState<[], []>, Left, Right, True, False>);
/** Applies a Conditional action to the given types. */
declare function Conditional<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema>(left: Left, right: Right, true_: True, false_: False, options?: TSchemaOptions): TConditional<Left, Right, True, False>;

type TConditionalOperation<Context extends TProperties, State extends TState, Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema, ExtendsResult extends TResult = TExtends<Context, Left, Right>> = (ExtendsResult extends ExtendsResult.TExtendsUnion<infer InferredContext extends TProperties> ? TUnion<[TInstantiateType<InferredContext, State, True>, TInstantiateType<Context, State, False>]> : ExtendsResult extends ExtendsResult.TExtendsTrue<infer InferredContext extends TProperties> ? TInstantiateType<InferredContext, State, True> : TInstantiateType<Context, State, False>);
type TConditionalAction<Context extends TProperties, State extends TState, Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema, Result extends TSchema = TCanInstantiate<[Left, Right]> extends true ? TConditionalOperation<Context, State, Left, Right, True, False> : TConditionalDeferred<Left, Right, True, False>> = Result;
type TConditionalInstantiate<Context extends TProperties, State extends TState, Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema, InstaniatedLeft extends TSchema = TInstantiateType<Context, State, Left>, InstaniatedRight extends TSchema = TInstantiateType<Context, State, Right>> = TConditionalAction<Context, State, InstaniatedLeft, InstaniatedRight, True, False>;

/** Creates a deferred ConstructorParameters action. */
type TConstructorParametersDeferred<Type extends TSchema> = (TDeferred<'ConstructorParameters', [Type]>);
/** Applies a ConstructorParameters action to a type. */
type TConstructorParameters<Type extends TSchema> = (TConstructorParametersAction<Type>);
/** Applies a ConstructorParameters action to a type. */
declare function ConstructorParameters<Type extends TSchema>(type: Type, options?: TSchemaOptions): TConstructorParameters<Type>;

type TConstructorParametersOperation<Type extends TSchema, Parameters extends TSchema[] = Type extends TConstructor ? Type['parameters'] : [], InstantiatedParameters extends TSchema[] = TInstantiateElements<{}, TState<[], []>, Parameters>, Result extends TSchema = TTuple<InstantiatedParameters>> = Result;
type TConstructorParametersAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TConstructorParametersOperation<Type> : TConstructorParametersDeferred<Type>> = Result;
type TConstructorParametersInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TConstructorParametersAction<InstantiatedType>;

/** Creates a deferred Exclude action. */
type TExcludeDeferred<Left extends TSchema, Right extends TSchema> = (TDeferred<'Exclude', [Left, Right]>);
/** Applies a Exclude action using the given types */
type TExclude<Left extends TSchema, Right extends TSchema> = (TExcludeAction<Left, Right>);
/** Applies a Exclude action using the given types */
declare function Exclude$1<Left extends TSchema, Right extends TSchema>(left: Left, right: Right, options?: TSchemaOptions): TExclude<Left, Right>;

type TExcludeAction<Left extends TSchema, Right extends TSchema, Result extends TSchema = TCanInstantiate<[Left, Right]> extends true ? TExcludeOperation<Left, Right> : TExcludeDeferred<Left, Right>> = Result;
type TExcludeInstantiate<Context extends TProperties, State extends TState, Left extends TSchema, Right extends TSchema, InstantiatedLeft extends TSchema = TInstantiateType<Context, State, Left>, InstantiatedRight extends TSchema = TInstantiateType<Context, State, Right>> = TExcludeAction<InstantiatedLeft, InstantiatedRight>;

/** Creates a deferred Extract action. */
type TExtractDeferred<Left extends TSchema, Right extends TSchema> = (TDeferred<'Extract', [Left, Right]>);
/** Applies an Extract action using the given types. */
type TExtract<Left extends TSchema, Right extends TSchema> = (TExtractAction<Left, Right>);
/** Applies an Extract action using the given types. */
declare function Extract$1<Left extends TSchema, Right extends TSchema>(left: Left, right: Right, options?: TSchemaOptions): TExtract<Left, Right>;

type TExtractType<Left extends TSchema, Right extends TSchema, Check extends TResult = TExtends<{}, Left, Right>, Result extends TSchema[] = Check extends TExtendsTrueLike ? [Left] : []> = Result;
type TExtractUnion<Left extends TSchema[], Right extends TSchema, Result extends TSchema[] = []> = (Left extends [infer Head extends TSchema, ...infer Tail extends TSchema[]] ? TExtractUnion<Tail, Right, [...Result, ...TExtractType<Head, Right>]> : Result);
type TExtractOperation<Left extends TSchema, Right extends TSchema, Evaluated extends TSchema = TEvaluateType<Left>, Canonical extends TSchema[] = Evaluated extends TUnion<infer Types extends TSchema[]> ? Types : [Evaluated], Remaining extends TSchema[] = TExtractUnion<Canonical, Right>, Result extends TSchema = TEvaluateUnion<Remaining>> = Result;

type TExtractAction<Left extends TSchema, Right extends TSchema, Result extends TSchema = TCanInstantiate<[Left, Right]> extends true ? TExtractOperation<Left, Right> : TExtractDeferred<Left, Right>> = Result;
type TExtractInstantiate<Context extends TProperties, State extends TState, Left extends TSchema, Right extends TSchema, InstantiatedLeft extends TSchema = TInstantiateType<Context, State, Left>, InstantiatedRight extends TSchema = TInstantiateType<Context, State, Right>> = TExtractAction<InstantiatedLeft, InstantiatedRight>;

type TKeysToLiterals<Keys extends PropertyKey[], Result extends TLiteral[] = []> = (Keys extends [infer Left extends PropertyKey, ...infer Right extends PropertyKey[]] ? (Left extends TLiteralValue ? TKeysToLiterals<Right, [...Result, TLiteral<Left>]> : TKeysToLiterals<Right, Result>) : Result);
type TKeysToIndexer<Keys extends PropertyKey[], Literals extends TLiteral[] = TKeysToLiterals<Keys>, Result extends TSchema = TUnion<Literals>> = Result;

/** Creates a deferred Index action. */
type TIndexDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Index', [Type, Indexer]>);
/** Applies a Index action using the given types. */
type TIndex<Type extends TSchema, Indexer extends TSchema> = (TIndexAction<Type, Indexer>);
/** Applies a Index action using the given types. */
declare function Index<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TIndex<Type, TKeysToIndexer<Indexer>>;
/** Applies a Index action using the given types. */
declare function Index<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TIndex<Type, Indexer>;

type TFromCyclic$4<Defs extends TProperties, Ref extends string, Target extends TSchema = TCyclicTarget<Defs, Ref>, Result extends TProperties = TFromType$a<Target>> = Result;

type TFromDependent$4<If extends TSchema, Then extends TSchema, Else extends TSchema, Evaluated extends TSchema = TEvaluateDependent<If, Then, Else>, Result extends TSchema = TFromType$a<Evaluated>> = Result;

type TCollapseIntersectProperties<Left extends TProperties, Right extends TProperties, LeftKeys extends keyof Left = Exclude<keyof Left, keyof Right>, RightKeys extends keyof Right = Exclude<keyof Right, keyof Left>, SharedKeys extends keyof Left & keyof Right = Extract<keyof Left, keyof Right>, LeftProperties extends TProperties = {
    [Key in LeftKeys]: Left[Key];
}, RightProperties extends TProperties = {
    [Key in RightKeys]: Right[Key];
}, SharedProperties extends TProperties = {
    [Key in SharedKeys]: TEvaluatePropertyIntersect<Left[Key], Right[Key]>;
}, Unique extends TProperties = TAssign<LeftProperties, RightProperties>, Shared extends TProperties = TAssign<Unique, SharedProperties>> = Shared;
type TFromIntersect$4<Types extends TSchema[], Result extends TProperties = {}> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromIntersect$4<Right, TCollapseIntersectProperties<Result, TFromType$a<Left>>> : {
    [Key in keyof Result]: Result[Key];
});

type TFromObject$5<Properties extends TProperties> = (Properties);

type TFromTuple$3<Types extends TSchema[], Object extends TSchema = TTupleToObject<TTuple<Types>>, Result extends TSchema = TFromType$a<Object>> = Result;

type TCollapseUnionProperties<Left extends TProperties, Right extends TProperties, SharedKeys extends PropertyKey = keyof Left & keyof Right, Result extends TProperties = {
    [Key in SharedKeys]: TEvaluatePropertyUnion<Left[Key], Right[Key]>;
}> = Result;
type TReduceVariants<Types extends TSchema[], Result extends TProperties> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TReduceVariants<Right, TCollapseUnionProperties<Result, TFromType$a<Left>>> : Result);
type TFromUnion$5<Types extends TSchema[]> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TReduceVariants<Right, TFromType$a<Left>> : TUnreachable);

type TFromType$a<Type extends TSchema, Result extends TProperties = (Type extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? TFromCyclic$4<Defs, Ref> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TFromDependent$4<If, Then, Else> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromIntersect$4<Types> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$5<Types> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTuple$3<Types> : Type extends TObject<infer Properties extends TProperties> ? TFromObject$5<Properties> : {})> = Result;

type TCollapseToObject<Type extends TSchema, Properties extends TProperties = TFromType$a<Type>, Result extends TSchema = TObject<Properties>> = Result;

type TConvertToIntegerKey<Value extends TLiteralValue, Normal extends string = `${Value}`, Result extends TLiteralValue = (Normal extends ` ${infer _ extends number}` ? Normal : Normal extends `${infer _ extends number} ` ? Normal : Normal extends `0${infer _ extends number}` ? Normal : Normal extends `-${infer _ extends number}` ? Normal : Normal extends `${infer Value extends number}` ? Value : Value)> = Result;

type TNormalizeLiteral<Value extends TLiteralValue, Result extends TSchema = TLiteral<TConvertToIntegerKey<Value>>> = Result;
type TNormalizeIndexerTypes<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TNormalizeIndexerTypes<Right, [...Result, TNormalizeIndexer<Left>]> : Result);
type TNormalizeIndexer<Type extends TSchema, Result extends TSchema = (Type extends TIntersect<infer Types extends TSchema[]> ? TIntersect<TNormalizeIndexerTypes<Types>> : Type extends TUnion<infer Types extends TSchema[]> ? TUnion<TNormalizeIndexerTypes<Types>> : Type extends TLiteral<infer Value extends TLiteralValue> ? TNormalizeLiteral<Value> : Type)> = Result;
type TFromArray$2<Type extends TSchema, Indexer extends TSchema, NormalizedIndexer extends TSchema = TNormalizeIndexer<Indexer>, Check extends TResult = TExtends<{}, NormalizedIndexer, TNumber$1>, Result extends TSchema = (Check extends TExtendsTrueLike ? Type : Indexer extends TLiteral<infer _ extends 'length'> ? TNumber$1 : TNever)> = Result;

type TFromCyclic$3<Defs extends TProperties, Ref extends string, Target extends TSchema = TCyclicTarget<Defs, Ref>, Result extends string[] = TFromType$9<Target>> = Result;

type TFromDependent$3<If extends TSchema, Then extends TSchema, Else extends TSchema, Evaluated extends TSchema = TEvaluateDependent<If, Then, Else>, Result extends string[] = TFromType$9<Evaluated>> = Result;

type TFromEnum$1<Values extends TEnumValue[], Evaluated extends TSchema = TEvaluateEnum<Values>, Result extends string[] = TFromType$9<Evaluated>> = Result;

type TFromIntersect$3<Types extends TSchema[], Evaluated extends TSchema = TEvaluateIntersect<Types>, Result extends string[] = TFromType$9<Evaluated>> = Result;

type TFromLiteral$1<Value extends TLiteralValue, Result extends string[] = [`${Value}`]> = Result;

type TFromTemplateLiteral$1<Pattern extends string, Evaluated extends TSchema = TEvaluateTemplateLiteral<Pattern>, Result extends string[] = TFromType$9<Evaluated>> = Result;

type TFromUnion$4<Types extends TSchema[], Result extends string[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$4<Right, [...Result, ...TFromType$9<Left>]> : Result);

type TFromType$9<Indexer extends TSchema, Result extends string[] = (Indexer extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? TFromCyclic$3<Defs, Ref> : Indexer extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TFromDependent$3<If, Then, Else> : Indexer extends TEnum<infer Values extends TEnumValue[]> ? TFromEnum$1<Values> : Indexer extends TIntersect<infer Types extends TSchema[]> ? TFromIntersect$3<Types> : Indexer extends TLiteral<infer Value extends TLiteralValue> ? TFromLiteral$1<Value> : Indexer extends TTemplateLiteral<infer Pattern extends string> ? TFromTemplateLiteral$1<Pattern> : Indexer extends TUnion<infer Types extends TSchema[]> ? TFromUnion$4<Types> : [
])> = Result;

type TToIndexableKeys<Indexer extends TSchema, Result extends string[] = TFromType$9<Indexer>> = Result;

type TFromTypes<Properties extends TProperties, Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromTypes<Properties, Right, [...Result, TFromType$8<Properties, Left>]> : Result);
type TFromType$8<Properties extends TProperties, Type extends TSchema> = (Type extends TArray<infer Type extends TSchema> ? TArray<TFromType$8<Properties, Type>> : Type extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TConstructor<TFromTypes<Properties, Parameters>, TFromType$8<Properties, InstanceType>> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TFunction<TFromTypes<Properties, Parameters>, TFromType$8<Properties, ReturnType>> : Type extends TTuple<infer Types extends TSchema[]> ? TTuple<TFromTypes<Properties, Types>> : Type extends TUnion<infer Types extends TSchema[]> ? TUnion<TFromTypes<Properties, Types>> : Type extends TIntersect<infer Types extends TSchema[]> ? TIntersect<TFromTypes<Properties, Types>> : Type extends TThis ? TObject<Properties> : Type);
type TExpandThis<Properties extends TProperties, Type extends TSchema, Result extends TSchema = TFromType$8<Properties, Type>> = Result;

type TIndexProperty<Properties extends TProperties, Key extends string, CanonicalKey extends string = keyof Properties extends string | number ? `${keyof Properties}` : never, SelectedType extends TSchema = Key extends CanonicalKey ? Properties[Key] : TNever, Result extends TSchema = TExpandThis<Properties, SelectedType>> = Result;
type TIndexProperties<Properties extends TProperties, Keys extends string[], Result extends TSchema[] = []> = (Keys extends [infer Left extends string, ...infer Right extends string[]] ? TIndexProperties<Properties, Right, [...Result, TIndexProperty<Properties, Left>]> : Result);
type TFromIndexer<Properties extends TProperties, Indexer extends TSchema, Keys extends string[] = TToIndexableKeys<Indexer>, Variants extends TSchema[] = TIndexProperties<Properties, Keys>, Result extends TSchema = TEvaluateUnion<Variants>> = Result;
type TNumericKeys<Keys extends string[], Result extends string[] = []> = (Keys extends [infer Left extends string, ...infer Right extends string[]] ? Left extends `${infer _ extends number}` ? TNumericKeys<Right, [...Result, Left]> : TNumericKeys<Right, Result> : Result);
type TFromIndexerNumber<Properties extends TProperties, Keys extends string[] = TPropertyKeys<Properties>, NumericKeys extends string[] = TNumericKeys<Keys>, Variants extends TSchema[] = TIndexProperties<Properties, NumericKeys>, Result extends TSchema = TEvaluateUnion<Variants>> = Result;
type TFromObject$4<Properties extends TProperties, Indexer extends TSchema, Result extends TSchema = Indexer extends TNumber$1 ? TFromIndexerNumber<Properties> : TFromIndexer<Properties, Indexer>> = Result;

type TConvertLiteral<Value extends TLiteralValue, Result extends TSchema = TLiteral<TConvertToIntegerKey<Value>>> = Result;
type TArrayIndexerTypes<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TArrayIndexerTypes<Right, [...Result, TFormatArrayIndexer<Left>]> : Result);
/** Formats embedded integer-like strings on an Indexer to be number values inline with TS indexing | coercion behaviors. */
type TFormatArrayIndexer<Type extends TSchema, Result extends TSchema = (Type extends TIntersect<infer Types extends TSchema[]> ? TIntersect<TArrayIndexerTypes<Types>> : Type extends TUnion<infer Types extends TSchema[]> ? TUnion<TArrayIndexerTypes<Types>> : Type extends TLiteral<infer Value extends TLiteralValue> ? TConvertLiteral<Value> : Type)> = Result;

type TIndexElementsWithIndexer<Types extends TSchema[], Indexer extends TSchema, Result extends TSchema[] = []> = (Types extends [...infer Left extends TSchema[], infer Right extends TSchema] ? TExtends<{}, TLiteral<Left['length']>, Indexer> extends TExtendsTrueLike ? TIndexElementsWithIndexer<Left, Indexer, [Right, ...Result]> : TIndexElementsWithIndexer<Left, Indexer, Result> : Result);
type TFromTupleWithIndexer<Types extends TSchema[], Indexer extends TSchema, ArrayIndexer extends TSchema = TFormatArrayIndexer<Indexer>, Elements extends TSchema[] = TIndexElementsWithIndexer<Types, ArrayIndexer>, Result extends TSchema = TEvaluateUnionFast<Elements>> = Result;
type TFromTupleWithoutIndexer<Types extends TSchema[], Result extends TSchema = TEvaluateUnionFast<Types>> = Result;
type TFromTuple$2<Types extends TSchema[], Indexer extends TSchema, Result extends TSchema = (Indexer extends TLiteral<infer _ extends 'length'> ? TLiteral<Types['length']> : Indexer extends TNumber$1 | TInteger$1 ? TFromTupleWithoutIndexer<Types> : TFromTupleWithIndexer<Types, Indexer>)> = Result;

type TFromType$7<Type extends TSchema, Indexer extends TSchema> = (Type extends TArray<infer Type extends TSchema> ? TFromArray$2<Type, Indexer> : Type extends TObject<infer Properties extends TProperties> ? TFromObject$4<Properties, Indexer> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTuple$2<Types, Indexer> : TNever);

type TNormalizeType$1<Type extends TSchema, Result extends TSchema = (Type extends TCyclic ? TCollapseToObject<Type> : Type extends TDependent$1 ? TCollapseToObject<Type> : Type extends TIntersect ? TCollapseToObject<Type> : Type extends TUnion ? TCollapseToObject<Type> : Type)> = Result;
type TIndexAction<Type extends TSchema, Indexer extends TSchema, Result extends TSchema = TCanInstantiate<[Type, Indexer]> extends true ? TFromType$7<TNormalizeType$1<Type>, Indexer> : TIndexDeferred<Type, Indexer>> = Result;
type TIndexInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, Indexer extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>, InstantiatedIndexer extends TSchema = TInstantiateType<Context, State, Indexer>> = TIndexAction<InstantiatedType, InstantiatedIndexer>;

/** Creates a deferred InstanceType action. */
type TInstanceTypeDeferred<Type extends TSchema> = (TDeferred<'InstanceType', [Type]>);
/** Applies a InstanceType action to the given type. */
type TInstanceType<Type extends TSchema> = (TInstanceTypeAction<Type>);
/** Applies a InstanceType action to the given type. */
declare function InstanceType<Type extends TSchema>(type: Type, options?: TSchemaOptions): TInstanceType<Type>;

type TInstanceTypeOperation<Type extends TSchema> = (Type extends TConstructor ? Type['instanceType'] : TNever);
type TInstanceTypeAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TInstanceTypeOperation<Type> : TInstanceTypeDeferred<Type>> = Result;
type TInstanceTypeInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TInstanceTypeAction<InstantiatedType>;

/** Creates a deferred KeyOf action. */
type TKeyOfDeferred<Type extends TSchema> = (TDeferred<'KeyOf', [Type]>);
/** Applies a KeyOf action to the given type. */
type TKeyOf<Type extends TSchema> = (TKeyOfAction<Type>);
/** Applies a KeyOf action to the given type. */
declare function KeyOf<Type extends TSchema>(type: Type, options?: TSchemaOptions): TKeyOf<Type>;

type TFromAny<Result = TUnion<[TNumber$1, TString$1, TSymbol]>> = Result;

type TFromArray$1<_Type extends TSchema> = TNumber$1;

type TFromPropertyKeys<Keys extends PropertyKey[], Result extends TSchema[] = []> = (Keys extends [infer Left extends PropertyKey, ...infer Right extends PropertyKey[]] ? Left extends TLiteralValue ? TFromPropertyKeys<Right, [...Result, TLiteral<Left>]> : TUnreachable : Result);
type TFromObject$3<Properties extends TProperties, PropertyKeys extends PropertyKey[] = TUnionToTuple<keyof Properties>, Variants extends TSchema[] = TFromPropertyKeys<PropertyKeys>, Result extends TSchema = TEvaluateUnionFast<Variants>> = Result;

type TFromRecord<Type extends TRecord, Result extends TSchema = TRecordKey<Type>> = Result;

type TFromTuple$1<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [...infer Left extends TSchema[], infer _ extends TSchema] ? TFromTuple$1<Left, [TLiteral<Left['length']>, ...Result]> : TEvaluateUnionFast<Result>);

type TFromType$6<Type extends TSchema> = (Type extends TAny ? TFromAny : Type extends TArray<infer Type extends TSchema> ? TFromArray$1<Type> : Type extends TObject<infer Properties extends TProperties> ? TFromObject$3<Properties> : Type extends TRecord ? TFromRecord<Type> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTuple$1<Types> : TNever);

type TNormalizeType<Type extends TSchema, Result extends TSchema = (Type extends TCyclic ? TCollapseToObject<Type> : Type extends TDependent$1 ? TCollapseToObject<Type> : Type extends TIntersect ? TCollapseToObject<Type> : Type extends TUnion ? TCollapseToObject<Type> : Type)> = Result;
type TKeyOfAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$6<TNormalizeType<Type>> : TKeyOfDeferred<Type>> = Result;
type TKeyOfInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TKeyOfAction<InstantiatedType>;

/** Creates a deferred Mapped action. */
type TMappedDeferred<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = (TDeferred<'Mapped', [Identifier, Type, As, Property]>);
/** Applies a Mapped action using the given types. */
type TMapped<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = (TMappedAction<{}, TState<[], []>, Identifier, Type, As, Property>);
/** Applies a Mapped action using the given types. */
declare function Mapped<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema>(identifier: Identifier, type: Type, as: As, property: Property, options?: TSchemaOptions): TMapped<Identifier, Type, As, Property>;

type TFromTemplateLiteral<Pattern extends string, Evaluated extends TSchema = TEvaluateTemplateLiteral<Pattern>, Result extends TSchema[] = TFromType$5<Evaluated>> = Result;
type TFromUnion$3<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$3<Right, [...Result, ...TFromType$5<Left>]> : Result);
type TFromEnum<Values extends TEnumValue[], Evaluated extends TSchema = TEvaluateEnum<Values>, Result extends TSchema[] = TFromType$5<Evaluated>> = Result;
type TFromLiteral<Value extends TLiteralValue, Result extends TSchema[] = Value extends number ? [TLiteral<`${Value}`>] : [TLiteral<Value>]> = Result;
type TFromType$5<Type extends TSchema, Result extends TSchema[] = (Type extends TEnum<infer Values extends TEnumValue[]> ? TFromEnum<Values> : Type extends TLiteral<infer Value extends number> ? TFromLiteral<Value> : Type extends TTemplateLiteral<infer Pattern extends string> ? TFromTemplateLiteral<Pattern> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$3<Types> : [
    Type
])> = Result;
type TMappedVariants<Type extends TSchema, Result extends TSchema[] = TFromType$5<Type>> = Result;

type TCanonicalAs<InstantiatedAs extends TSchema, Result extends TSchema = InstantiatedAs extends TTemplateLiteral<infer Pattern extends string> ? TEvaluateTemplateLiteral<Pattern> : InstantiatedAs> = Result;
type TMappedVariant<Context extends TProperties, State extends TState, Identifier extends TIdentifier, Variant extends TSchema, As extends TSchema, Property extends TSchema, VariantContext extends TProperties = TAssign<Context, {
    [_ in Identifier['name']]: Variant;
}>, InstantiatedAs extends TSchema = TInstantiateType<VariantContext, State, As>, CanonicalAs extends TSchema = TCanonicalAs<InstantiatedAs>, InstantiatedProperty extends TSchema = TInstantiateType<VariantContext, State, Property>, Result extends TProperties = CanonicalAs extends TLiteral<string | number> ? {
    [_ in CanonicalAs['const']]: InstantiatedProperty;
} : {}> = Result;
type TMappedProperties<Context extends TProperties, State extends TState, Identifier extends TIdentifier, Variants extends TSchema[], As extends TSchema, Property extends TSchema, Result extends TProperties[] = []> = (Variants extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TMappedProperties<Context, State, Identifier, Right, As, Property, [...Result, TMappedVariant<Context, State, Identifier, Left, As, Property>]> : Result);
type TReduceProperties<Properties extends TProperties[], Result extends TSchema[] = []> = (Properties extends [infer Left extends TProperties, ...infer Right extends TProperties[]] ? TReduceProperties<Right, [...Result, TObject<Left>]> : Result);
type TMappedOperation<Context extends TProperties, State extends TState, Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema, Variants extends TSchema[] = TMappedVariants<Type>, MappedProperties extends TProperties[] = TMappedProperties<Context, State, Identifier, Variants, As, Property>, MappedObjects extends TSchema[] = TReduceProperties<MappedProperties>, Result extends TSchema = TEvaluateIntersect<MappedObjects>> = Result;

type TMappedAction<Context extends TProperties, State extends TState, Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TMappedOperation<Context, State, Identifier, Type, As, Property> : TMappedDeferred<Identifier, Type, As, Property>> = Result;
type TMappedInstantiate<Context extends TProperties, State extends TState, Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema, InstaniatedType extends TSchema = TInstantiateType<Context, State, Type>> = TMappedAction<Context, State, Identifier, InstaniatedType, As, Property>;

type TInstantiateCyclics<Context extends TProperties, Declarations extends TProperties, CyclicKeys extends string[], DeclarationContext extends TProperties = TAssign<Context, Declarations>, Result extends TProperties = {
    [Key in Extract<keyof Declarations, CyclicKeys[number]>]: TInstantiateCyclic<DeclarationContext, Key, Declarations[Key]>;
}> = Result;
type TInstantiateNonCyclics<Context extends TProperties, Declarations extends TProperties, CyclicKeys extends string[], DeclarationContext extends TProperties = TAssign<Context, Declarations>, Result extends TProperties = {
    [Key in Exclude<keyof Declarations, CyclicKeys[number]>]: TInstantiateType<DeclarationContext, TState<[], []>, Declarations[Key]>;
}> = Result;
type TInstantiateModule<Context extends TProperties, Declarations extends TProperties, CyclicCandidates extends string[] = TCyclicCandidates<Declarations>, InstantiatedCyclics extends TProperties = TInstantiateCyclics<Context, Declarations, CyclicCandidates>, InstantiatedNonCyclics extends TProperties = TInstantiateNonCyclics<Context, Declarations, CyclicCandidates>, InstantiatedModule extends TProperties = InstantiatedCyclics & InstantiatedNonCyclics> = {
    [Key in keyof InstantiatedModule]: InstantiatedModule[Key];
} & {};
type TModuleInstantiate<Context extends TProperties, _State extends TState, Declarations extends TProperties, InstantiatedModule extends TProperties = TInstantiateModule<Context, Declarations>> = InstantiatedModule;

/** Creates a deferred NonNullable action. */
type TNonNullableDeferred<Type extends TSchema> = (TDeferred<'NonNullable', [Type]>);
/** Applies a NonNullable action to the given type. */
type TNonNullable<Type extends TSchema> = (TNonNullableAction<Type>);
/** Applies a NonNullable action to the given type. */
declare function NonNullable<Type extends TSchema>(type: Type, options?: TSchemaOptions): TNonNullable<Type>;

type TNonNullableOperation<Type extends TSchema, Excluded extends TSchema = TUnion<[TNull, TUndefined]>> = TExcludeAction<Type, Excluded>;
type TNonNullableAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TNonNullableOperation<Type> : TNonNullableDeferred<Type>> = Result;
type TNonNullableInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TNonNullableAction<InstantiatedType>;

/** Creates a deferred Omit action. */
type TOmitDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Omit', [Type, Indexer]>);
/** Applies a Omit action using the given types. */
type TOmit<Type extends TSchema, Indexer extends TSchema> = (TOmitAction<Type, Indexer>);
/** Applies a Omit action using the given types. */
declare function Omit$1<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TOmit<Type, TKeysToIndexer<Indexer>>;
/** Applies a Omit action using the given types. */
declare function Omit$1<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TOmit<Type, Indexer>;

/** Transforms a type into a TProperties used for indexing operations */
type TToIndexable<Type extends TSchema, Collapsed extends TSchema = TCollapseToObject<Type>, Result extends TProperties = (Collapsed extends TObject<infer Properties extends TProperties> ? Properties : TUnreachable)> = Result;

type TNormalKeys<Keys extends string[], UnionKeys extends string = Keys[number], Result extends string | number = (UnionKeys extends `${infer Value extends number}` ? UnionKeys | Value : UnionKeys)> = Result;
type TFromKeys$1<Properties extends TProperties, Keys extends string[], Omitted extends TProperties = Omit<Properties, TNormalKeys<Keys>>, Result extends TProperties = {
    [Key in keyof Omitted]: Omitted[Key];
}> = Result;
type TFromType$4<Type extends TSchema, Indexer extends TSchema, Indexable extends TProperties = TToIndexable<Type>, IndexableKeys extends string[] = TToIndexableKeys<Indexer>, Omitted extends TProperties = TFromKeys$1<Indexable, IndexableKeys>, Result extends TSchema = TObject<Omitted>> = Result;

type TOmitAction<Type extends TSchema, Indexer extends TSchema, Result extends TSchema = TCanInstantiate<[Type, Indexer]> extends true ? TFromType$4<Type, Indexer> : TOmitDeferred<Type, Indexer>> = Result;
type TOmitInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, Indexer extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>, InstantiatedIndexer extends TSchema = TInstantiateType<Context, State, Indexer>> = TOmitAction<InstantiatedType, InstantiatedIndexer>;

/** Creates a deferred Parameters action. */
type TParametersDeferred<Type extends TSchema> = (TDeferred<'Parameters', [Type]>);
/** Applies a Parameters action to the given type. */
type TParameters<Type extends TSchema> = (TParametersAction<Type>);
/** Applies a Parameters action to the given type. */
declare function Parameters<Type extends TSchema>(type: Type, options?: TSchemaOptions): TParameters<Type>;

type TParametersOperation<Type extends TSchema, Parameters extends TSchema[] = Type extends TFunction ? Type['parameters'] : [], InstantiatedParameters extends TSchema[] = TInstantiateElements<{}, TState<[], []>, Parameters>, Result extends TSchema = TTuple<InstantiatedParameters>> = Result;
type TParametersAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TParametersOperation<Type> : TParametersDeferred<Type>> = Result;
type TParametersInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TParametersAction<InstantiatedType>;

/** Creates a deferred Partial action. */
type TPartialDeferred<Type extends TSchema> = (TDeferred<'Partial', [Type]>);
/** Applies a Partial action to the given type. */
type TPartial<Type extends TSchema> = (TPartialAction<Type>);
/** Applies a Partial action to the given type. */
declare function Partial$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TPartial<Type>;

type TFromCyclic$2<Defs extends TProperties, Ref extends string, Target extends TSchema = TCyclicTarget<Defs, Ref>, Partial extends TSchema = TFromType$3<Target>, Result extends TSchema = TCyclic<TAssign<Defs, {
    [_ in Ref]: Partial;
}>, Ref>> = Result;

type TFromDependent$2<If extends TSchema, Then extends TSchema, Else extends TSchema, Evaluated extends TSchema = TEvaluateDependent<If, Then, Else>, Result extends TSchema = TFromType$3<Evaluated>> = Result;

type TFromIntersect$2<Types extends TSchema[], Evaluated extends TSchema = TEvaluateIntersect<Types>, Result extends TSchema = TFromType$3<Evaluated>> = Result;

type TFromUnion$2<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$2<Right, [...Result, TFromType$3<Left>]> : TUnion<Result>);

type TFromObject$2<Properties extends TProperties, Mapped extends TProperties = {
    [Key in keyof Properties]: TAddOptional<Properties[Key]>;
}, Result extends TSchema = TObject<Mapped>> = Result;

type TFromType$3<Type extends TSchema> = (Type extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? TFromCyclic$2<Defs, Ref> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TFromDependent$2<If, Then, Else> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromIntersect$2<Types> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$2<Types> : Type extends TObject<infer Properties extends TProperties> ? TFromObject$2<Properties> : TObject<{}>);

type TPartialAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$3<Type> : TPartialDeferred<Type>> = Result;
type TPartialInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TPartialAction<InstantiatedType>;

/** Creates a deferred Pick action. */
type TPickDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Pick', [Type, Indexer]>);
/** Applies a Pick action using the given types. */
type TPick<Type extends TSchema, Indexer extends TSchema> = (TPickAction<Type, Indexer>);
/** Applies a Pick action using the given types. */
declare function Pick$1<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TPick<Type, TKeysToIndexer<Indexer>>;
/** Applies a Pick action using the given types. */
declare function Pick$1<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TPick<Type, Indexer>;

type TComparable<Indexable extends TProperties> = (keyof Indexable extends string | number ? `${keyof Indexable}` : never);
type TFromKeys<Indexable extends TProperties, Keys extends string[], Result extends TProperties = {}> = (Keys extends [infer Left extends string, ...infer Right extends string[]] ? Left extends TComparable<Indexable> ? TFromKeys<Indexable, Right, TAssign<Result, {
    [_ in Left]: Indexable[Left];
}>> : TFromKeys<Indexable, Right, Result> : Result);
type TFromType$2<Type extends TSchema, Indexer extends TSchema, Indexable extends TProperties = TToIndexable<Type>, Keys extends string[] = TToIndexableKeys<Indexer>, Applied extends TProperties = TFromKeys<Indexable, Keys>, Result extends TSchema = TObject<Applied>> = Result;

type TPickAction<Type extends TSchema, Indexer extends TSchema, Result extends TSchema = TCanInstantiate<[Type, Indexer]> extends true ? TFromType$2<Type, Indexer> : TPickDeferred<Type, Indexer>> = Result;
type TPickInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, Indexer extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>, InstantiatedIndexer extends TSchema = TInstantiateType<Context, State, Indexer>> = TPickAction<InstantiatedType, InstantiatedIndexer>;

/** Creates a deferred ReadonlyType action. */
type TReadonlyObjectDeferred<Type extends TSchema> = (TDeferred<'ReadonlyObject', [Type]>);
/** This type is an alias for TypeScript's `Readonly<T>` utility type. It will make all properties of a TObject readonly or marks an TArray or TTuple as immutable `readonly T[]`. */
type TReadonlyObject<Type extends TSchema> = (TReadonlyObjectAction<Type>);
/** This type is an alias for TypeScript's `Readonly<T>` utility type. It will make all properties of a TObject readonly or marks an TArray or TTuple as immutable `readonly T[]`. */
declare function ReadonlyObject<Type extends TSchema>(type: Type, options?: TSchemaOptions): TReadonlyObject<Type>;
/**
 * This type has been renamed to ReadonlyObject.
 * @deprecated
*/
declare const ReadonlyType: typeof ReadonlyObject;

type TFromArray<Type extends TSchema, Result extends TSchema = TAddImmutable<TArray<Type>>> = Result;

type TFromCyclic$1<Defs extends TProperties, Ref extends string, Target extends TSchema = TCyclicTarget<Defs, Ref>, Partial extends TSchema = TFromType$1<Target>, Result extends TSchema = TCyclic<TAssign<Defs, {
    [_ in Ref]: Partial;
}>, Ref>> = Result;

type TFromDependent$1<If extends TSchema, Then extends TSchema, Else extends TSchema, Evaluated extends TSchema = TEvaluateDependent<If, Then, Else>, Result extends TSchema = TFromType$1<Evaluated>> = Result;

type TFromIntersect$1<Types extends TSchema[], Evaluated extends TSchema = TEvaluateIntersect<Types>, Result extends TSchema = TFromType$1<Evaluated>> = Result;

type TFromObject$1<Properties extends TProperties, Mapped extends TProperties = {
    [Key in keyof Properties]: TAddReadonly<Properties[Key]>;
}, Result extends TSchema = TObject<Mapped>> = Result;

type TFromTuple<Types extends TSchema[], Result extends TSchema = TAddImmutable<TTuple<Types>>> = Result;

type TFromUnion$1<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion$1<Right, [...Result, TFromType$1<Left>]> : TUnion<Result>);

type TFromType$1<Type extends TSchema> = (Type extends TArray<infer Type extends TSchema> ? TFromArray<Type> : Type extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? TFromCyclic$1<Defs, Ref> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TFromDependent$1<If, Then, Else> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromIntersect$1<Types> : Type extends TObject<infer Properties extends TProperties> ? TFromObject$1<Properties> : Type extends TTuple<infer Types extends TSchema[]> ? TFromTuple<Types> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion$1<Types> : Type);

type TReadonlyObjectAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType$1<Type> : TReadonlyObjectDeferred<Type>> = Result;
type TReadonlyObjectInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TReadonlyObjectAction<InstantiateType>;

type TRefInstantiate<Context extends TProperties, State extends TState, Type extends TRef, Ref extends string> = (Ref extends State['visited'][number] ? Type : Ref extends keyof Context ? TInstantiateType<Context, TState<State['callstack'], [...State['visited'], Ref]>, Context[Ref]> : Type);

type TFromCyclic<Defs extends TProperties, Ref extends string, Target extends TSchema = TCyclicTarget<Defs, Ref>, Partial extends TSchema = TFromType<Target>, Result extends TSchema = TCyclic<TAssign<Defs, {
    [_ in Ref]: Partial;
}>, Ref>> = Result;

type TFromDependent<If extends TSchema, Then extends TSchema, Else extends TSchema, Evaluated extends TSchema = TEvaluateDependent<If, Then, Else>, Result extends TSchema = TFromType<Evaluated>> = Result;

type TFromIntersect<Types extends TSchema[], Evaluated extends TSchema = TEvaluateIntersect<Types>, Result extends TSchema = TFromType<Evaluated>> = Result;

type TFromUnion<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TFromUnion<Right, [...Result, TFromType<Left>]> : TUnion<Result>);

/** Creates a deferred RemoveOptional action. */
type TRemoveOptionalDeferred<Type extends TSchema> = (TDeferred<'RemoveOptional', [Type]>);
/** Applies an RemoveOptional action to a type. */
type TRemoveOptional<Type extends TSchema> = (TRemoveOptionalAction<Type>);

type TFromObject<Properties extends TProperties, Mapped extends TProperties = {
    [Key in keyof Properties]: TRemoveOptional<Properties[Key]>;
}, Result extends TSchema = TObject<Mapped>> = Result;

type TFromType<Type extends TSchema> = (Type extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? TFromCyclic<Defs, Ref> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TFromDependent<If, Then, Else> : Type extends TIntersect<infer Types extends TSchema[]> ? TFromIntersect<Types> : Type extends TUnion<infer Types extends TSchema[]> ? TFromUnion<Types> : Type extends TObject<infer Properties extends TProperties> ? TFromObject<Properties> : TObject<{}>);

/** Creates a deferred Required action. */
type TRequiredDeferred<Type extends TSchema> = (TDeferred<'Required', [Type]>);
/** Applies a Required action to the given type. */
type TRequired<Type extends TSchema> = (TRequiredAction<Type>);
/** Applies a Required action to the given type. */
declare function Required$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TRequired<Type>;

type TRequiredAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TFromType<Type> : TRequiredDeferred<Type>> = Result;
type TRequiredInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TRequiredAction<InstantiatedType>;

/** Creates a deferred ReturnType action. */
type TReturnTypeDeferred<Type extends TSchema> = (TDeferred<'ReturnType', [Type]>);
/** Applies a ReturnType action to the given type. */
type TReturnType<Type extends TSchema> = (TReturnTypeAction<Type>);
/** Applies a ReturnType action to the given type. */
declare function ReturnType$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TReturnType<Type>;

type TReturnTypeOperation<Type extends TSchema> = (Type extends TFunction ? Type['returnType'] : TNever);
type TReturnTypeAction<Type extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TReturnTypeOperation<Type> : TReturnTypeDeferred<Type>> = Result;
type TReturnTypeInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TReturnTypeAction<InstantiatedType>;

/** Creates a deferred With action. */
type TWithDeferred<Type extends TSchema, Options extends TSchema> = (TDeferred<'With', [Type, Options]>);
/** Applies annotation options to the given type. */
type TWith<Type extends TSchema, Options extends TSchema> = (Type & Options);
/** Applies annotation options to the given type. */
declare function With<Type extends TSchema, const Options extends TSchema>(type: Type, options: Options): TWithAction<Type, Options>;

type TWithAction<Type extends TSchema, Options extends TSchema, Result extends TSchema = TCanInstantiate<[Type]> extends true ? TWith<Type, Options> : TWithDeferred<Type, Options>> = Result;
type TWithInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, Options extends TSchema, InstantiatedType extends TSchema = TInstantiateType<Context, State, Type>> = TWithAction<InstantiatedType, Options>;

type TSpreadElement<Type extends TSchema, Result extends TSchema[] = (Type extends TRest<infer Rest extends TSchema> ? (Rest extends TTuple<infer Elements extends TSchema[]> ? TRestSpread<Elements> : Rest extends TInfer<string, TSchema> ? [Type] : Rest extends TRef<string> ? [Type] : [
    TNever
]) : [Type])> = Result;
type TRestSpread<Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TRestSpread<Right, [...Result, ...TSpreadElement<Left>]> : Result);

interface TState<CallStack extends string[] = string[], Visited extends string[] = string[]> {
    callstack: CallStack;
    visited: Visited;
}
type TCanInstantiate<Types extends TSchema[]> = Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? Left extends TRef ? false : TCanInstantiate<Right> : true;
type TInstantiateProperties<Context extends TProperties, State extends TState, Properties extends TProperties, Result extends TProperties = {
    [Key in keyof Properties]: TInstantiateType<Context, State, Properties[Key]>;
}> = Result;
type TInstantiateElements<Context extends TProperties, State extends TState, Types extends TSchema[], Elements extends TSchema[] = TInstantiateTypes<Context, State, Types>, Result extends TSchema[] = TRestSpread<Elements>> = Result;
type TInstantiateTypes<Context extends TProperties, State extends TState, Types extends TSchema[], Result extends TSchema[] = []> = (Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TInstantiateTypes<Context, State, Right, [...Result, TInstantiateType<Context, State, Left>]> : Result);
type TWithModifiers<Type extends TSchema, InstantiatedType extends TSchema, WithOptional extends TSchema = Type extends TOptional ? TAddOptionalAction<InstantiatedType> : InstantiatedType, WithReadonly extends TSchema = Type extends TReadonly$1 ? TAddReadonlyAction<WithOptional> : WithOptional, WithImmutable extends TSchema = Type extends TImmutable ? TAddImmutableAction<WithReadonly> : WithReadonly> = WithImmutable;
type TInstantiateDeferred<Context extends TProperties, State extends TState, Action extends string, Parameters extends TSchema[]> = ([
    Action,
    Parameters
] extends ['AddImmutable', [infer Type extends TSchema]] ? TAddImmutableInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['RemoveImmutable', [infer Type extends TSchema]] ? TRemoveImmutableInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['AddReadonly', [infer Type extends TSchema]] ? TAddReadonlyInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['RemoveReadonly', [infer Type extends TSchema]] ? TRemoveReadonlyInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['AddOptional', [infer Type extends TSchema]] ? TAddOptionalInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['RemoveOptional', [infer Type extends TSchema]] ? TRemoveOptionalInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Capitalize', [infer Type extends TSchema]] ? TCapitalizeInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Conditional', [infer Left extends TSchema, infer Right extends TSchema, infer True extends TSchema, infer False extends TSchema]] ? TConditionalInstantiate<Context, State, Left, Right, True, False> : [
    Action,
    Parameters
] extends ['ConstructorParameters', [infer Type extends TSchema]] ? TConstructorParametersInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Evaluate', [infer Type extends TSchema]] ? TEvaluateInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Exclude', [infer Left extends TSchema, infer Right extends TSchema]] ? TExcludeInstantiate<Context, State, Left, Right> : [
    Action,
    Parameters
] extends ['Extract', [infer Left extends TSchema, infer Right extends TSchema]] ? TExtractInstantiate<Context, State, Left, Right> : [
    Action,
    Parameters
] extends ['Index', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TIndexInstantiate<Context, State, Type, Indexer> : [
    Action,
    Parameters
] extends ['InstanceType', [infer Type extends TSchema]] ? TInstanceTypeInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Interface', [infer Heritage extends TSchema[], infer Properties extends TProperties]] ? TInterfaceInstantiate<Context, State, Heritage, Properties> : [
    Action,
    Parameters
] extends ['KeyOf', [infer Type extends TSchema]] ? TKeyOfInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Lowercase', [infer Type extends TSchema]] ? TLowercaseInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Mapped', [infer Name extends TIdentifier, infer Key extends TSchema, infer As extends TSchema, infer Property extends TSchema]] ? TMappedInstantiate<Context, State, Name, Key, As, Property> : [
    Action,
    Parameters
] extends ['Module', [infer Declarations extends TProperties]] ? TModuleInstantiate<Context, State, Declarations> : [
    Action,
    Parameters
] extends ['NonNullable', [infer Type extends TSchema]] ? TNonNullableInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Pick', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TPickInstantiate<Context, State, Type, Indexer> : [
    Action,
    Parameters
] extends ['Parameters', [infer Type extends TSchema]] ? TParametersInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Partial', [infer Type extends TSchema]] ? TPartialInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Omit', [infer Type extends TSchema, infer Indexer extends TSchema]] ? TOmitInstantiate<Context, State, Type, Indexer> : [
    Action,
    Parameters
] extends ['ReadonlyObject', [infer Type extends TSchema]] ? TReadonlyObjectInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Record', [infer Key extends TSchema, infer Value extends TSchema]] ? TRecordInstantiate<Context, State, Key, Value> : [
    Action,
    Parameters
] extends ['Required', [infer Type extends TSchema]] ? TRequiredInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['ReturnType', [infer Type extends TSchema]] ? TReturnTypeInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['TemplateLiteral', [infer Types extends TSchema[]]] ? TTemplateLiteralInstantiate<Context, State, Types> : [
    Action,
    Parameters
] extends ['Uncapitalize', [infer Type extends TSchema]] ? TUncapitalizeInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['Uppercase', [infer Type extends TSchema]] ? TUppercaseInstantiate<Context, State, Type> : [
    Action,
    Parameters
] extends ['With', [infer Type extends TSchema, infer Options extends TSchema]] ? TWithInstantiate<Context, State, Type, Options> : TDeferred<Action, Parameters>);
type TInstantiateImmediate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiatedType extends TSchema = (Type extends TRef<infer Ref extends string> ? TRefInstantiate<Context, State, Type, Ref> : Type extends TArray<infer Type extends TSchema> ? TArray<TInstantiateType<Context, State, Type>> : Type extends TCall<infer Target extends TSchema, infer Parameters extends TSchema[]> ? TCallInstantiate<Context, State, Target, Parameters> : Type extends TConstructor<infer Parameters extends TSchema[], infer InstanceType extends TSchema> ? TConstructor<TInstantiateTypes<Context, State, Parameters>, TInstantiateType<Context, State, InstanceType>> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? TFunction<TInstantiateTypes<Context, State, Parameters>, TInstantiateType<Context, State, ReturnType>> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? TDependent$1<TInstantiateType<Context, State, If>, TInstantiateType<Context, State, Then>, TInstantiateType<Context, State, Else>> : Type extends TIntersect<infer Types extends TSchema[]> ? TIntersect<TInstantiateTypes<Context, State, Types>> : Type extends TObject<infer Properties extends TProperties> ? TObject<TInstantiateProperties<Context, State, Properties>> : Type extends TRecord<infer Key extends string, infer Type extends TSchema> ? TRecord<Key, TInstantiateType<Context, State, Type>> : Type extends TRest<infer Type extends TSchema> ? TRest<TInstantiateType<Context, State, Type>> : Type extends TTuple<infer Types extends TSchema[]> ? TTuple<TInstantiateElements<Context, State, Types>> : Type extends TUnion<infer Types extends TSchema[]> ? TUnion<TInstantiateTypes<Context, State, Types>> : Type), WithModifiers extends TSchema = TWithModifiers<Type, InstantiatedType>> = WithModifiers;
type TInstantiateType<Context extends TProperties, State extends TState, Type extends TSchema, Result extends TSchema = Type extends TDeferred<infer Action extends string, infer Types extends TSchema[]> ? TInstantiateDeferred<Context, State, Action, Types> : TInstantiateImmediate<Context, State, Type>> = Result;
/** Instantiates computed schematics using the given context and type. */
type TInstantiate<Context extends TProperties, Type extends TSchema> = (TInstantiateType<Context, TState<[], []>, Type>);
/** Instantiates computed schematics using the given context and type. */
declare function Instantiate<Context extends TProperties, Type extends TSchema>(context: Context, type: Type): TInstantiate<Context, Type>;

type TAddOptionalAction<Type extends TSchema, Result extends TSchema = '~optional' extends keyof Type ? Type : TOptional<Type>> = Result;
type TAddOptionalInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TAddOptionalAction<InstantiateType>;

/** Creates a deferred AddOptional action. */
type TAddOptionalDeferred<Type extends TSchema> = (TDeferred<'AddOptional', [Type]>);
/** Applies an AddOptional action to a type. */
type TAddOptional<Type extends TSchema> = (TAddOptionalAction<Type>);

type TOptional<Type extends TSchema = TSchema> = (Type & {
    '~optional': true;
});
/** Applies an Optional modifier to the given type. */
declare function Optional<Type extends TSchema>(type: Type): TAddOptional<Type>;
/** Returns true if the given value is TOptional */
declare function IsOptional(value: unknown): value is TOptional<TSchema>;

type StaticLast<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Type extends TSchema, Result extends unknown[]> = (Type extends TRest<infer RestType extends TSchema> ? RestType extends TArray<infer ArrayType extends TSchema> ? [...Result, ...TStaticElement<Direction, Context, This, ArrayType>[0][]] : [...Result, never] : [...Result, ...TStaticElement<Direction, Context, This, Type>]);
type TStaticElement<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Type extends TSchema, IsReadonly extends boolean = Type extends TReadonly$1 ? true : false, IsOptional extends boolean = Type extends TOptional ? true : false, Inferred extends unknown = StaticType<Direction, Context, This, Type>, Result extends [unknown?] = ([
    IsReadonly,
    IsOptional
] extends [true, true] ? [Readonly<Inferred>?] : [
    IsReadonly,
    IsOptional
] extends [false, true] ? [Inferred?] : [
    IsReadonly,
    IsOptional
] extends [true, false] ? [Readonly<Inferred>] : [
    Inferred
])> = Result;
type TStaticElements<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Types extends TSchema[], Result extends unknown[] = []> = (Types extends [infer Last extends TSchema] ? StaticLast<Direction, Context, This, Last, Result> : Types extends [infer Left extends TSchema, ...infer Right extends TSchema[]] ? TStaticElements<Direction, Context, This, Right, [...Result, ...TStaticElement<Direction, Context, This, Left>]> : Result);
type StaticTuple<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Tuple extends TSchema, Items extends TSchema[], Elements extends unknown[] = TStaticElements<Direction, Context, This, Items>, Result extends readonly unknown[] = (Tuple extends TImmutable ? readonly [...Elements] : Elements)> = Result;
/** Represents a Tuple type. */
interface TTuple<Types extends TSchema[] = TSchema[]> extends TSchema {
    '~kind': 'Tuple';
    type: 'array';
    additionalItems: false;
    items: Types;
    minItems: Types['length'];
}
/** Creates a Tuple type. */
declare function Tuple<Types extends TSchema[]>(types: [...Types], options?: TTupleOptions): TTuple<Types>;
/** Returns true if the given value is TTuple. */
declare function IsTuple(value: unknown): value is TTuple;

type StaticInstantiatedParameters<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Parameters extends TSchema[], Evaluated extends TSchema = TInstantiate<Context, TTuple<Parameters>>, Static extends unknown = StaticType<Direction, Context, This, Evaluated>, Result extends unknown[] = Static extends unknown[] ? Static : []> = Result;
type StaticFunction<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Parameters extends TSchema[], ReturnType extends TSchema, StaticParameters extends unknown[] = StaticInstantiatedParameters<Direction, Context, This, Parameters>, StaticReturnType extends unknown = StaticType<Direction, Context, This, ReturnType>, Result = (...args: StaticParameters) => StaticReturnType> = Result;
/** Represents a Function type. */
interface TFunction<Parameters extends TSchema[] = TSchema[], ReturnType extends TSchema = TSchema> extends TSchema {
    '~kind': 'Function';
    type: 'function';
    parameters: Parameters;
    returnType: ReturnType;
}
/** Creates a Function type. */
declare function _Function_<Parameters extends TSchema[], ReturnType extends TSchema>(parameters: [...Parameters], returnType: ReturnType, options?: TSchemaOptions): TFunction<Parameters, ReturnType>;

/** Returns true if the given value is TFunction. */
declare function IsFunction(value: unknown): value is TFunction;

type StaticConstructor<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Parameters extends TSchema[], InstanceType extends TSchema, StaticParameters extends unknown[] = StaticInstantiatedParameters<Direction, Context, This, Parameters>, StaticReturnType extends unknown = StaticType<Direction, Context, This, InstanceType>, Result = new (...args: StaticParameters) => StaticReturnType> = Result;
/** Represents a Constructor type. */
interface TConstructor<Parameters extends TSchema[] = TSchema[], InstanceType extends TSchema = TSchema> extends TSchema {
    '~kind': 'Constructor';
    type: 'constructor';
    parameters: Parameters;
    instanceType: InstanceType;
}
/** Creates a Constructor type. */
declare function Constructor<Parameters extends TSchema[], InstanceType extends TSchema>(parameters: [...Parameters], instanceType: InstanceType, options?: TSchemaOptions): TConstructor<Parameters, InstanceType>;
/** Returns true if the given value is a TConstructor. */
declare function IsConstructor(value: unknown): value is TConstructor;

type XSchemaObject = object;
type XSchemaBoolean = boolean;
type XSchema = XSchemaObject | XSchemaBoolean;

type XCanonicalTuple<Value extends readonly unknown[]> = (Value extends [infer Left, ...infer Right extends unknown[]] ? [XCanonical<Left>, ...XCanonicalTuple<Right>] : []);
type XCanonicalArray<Value extends unknown, Result extends unknown[] = XCanonical<Value>[]> = Result;
type XCanonicalObject<Value extends object, Result extends Record<PropertyKey, unknown> = {
    -readonly [Key in keyof Value]: XCanonical<Value[Key]>;
}> = Result;
type XCanonical<Schema extends unknown> = (Schema extends readonly [...infer Schemas extends unknown[]] ? XCanonicalTuple<Schemas> : Schema extends readonly (infer Schema)[] ? XCanonicalArray<Schema> : Schema extends object ? XCanonicalObject<Schema> : Schema);

interface XAdditionalProperties<AdditionalProperties extends XSchema = XSchema> {
    additionalProperties: AdditionalProperties;
}

interface XAnyOf<AnyOf extends XSchema[] = XSchema[]> {
    anyOf: AnyOf;
}

interface XAllOf<AllOf extends XSchema[] = XSchema[]> {
    allOf: AllOf;
}

interface XConst<Const extends unknown = unknown> {
    const: Const;
}

interface XEnum<Enum extends unknown[] = unknown[]> {
    enum: Enum;
}

interface XIf<If extends XSchema = XSchema> {
    if: If;
}

interface XItems<Items extends (XSchema | XSchema[]) = (XSchema | XSchema[])> {
    items: Items;
}

interface XOneOf<OneOf extends XSchema[] = XSchema[]> {
    oneOf: OneOf;
}

interface XPatternProperties<PatternProperties extends Record<PropertyKey, XSchema> = Record<PropertyKey, XSchema>> {
    patternProperties: PatternProperties;
}

interface XPrefixItems<PrefixItems extends XSchema[] = XSchema[]> {
    prefixItems: PrefixItems;
}

interface XProperties<Properties extends Record<PropertyKey, XSchema> = Record<PropertyKey, XSchema>> {
    properties: Properties;
}

interface XPropertyNames<PropertyNames extends XSchema = XSchema> {
    propertyNames: PropertyNames;
}

interface XRef<Ref extends string = string> {
    $ref: Ref;
}

interface XRequired<Required extends string[] = string[]> {
    required: Required;
}

interface XType<Type extends string | string[] = string | string[]> {
    type: Type;
}

interface XUnevaluatedProperties<UnevaluatedProperties extends XSchema = XSchema> {
    unevaluatedProperties: UnevaluatedProperties;
}

type XStaticAdditionalProperties<Stack extends string[], Root extends XSchema, Schema extends XSchema, Result extends Record<PropertyKey, unknown> = (Schema extends true ? {
    [key: string]: unknown;
} : Schema extends false ? {} : {
    [key: string]: XStaticSchema<Stack, Root, Schema>;
})> = Result;

type XStaticAllOf<Stack extends string[], Root extends XSchema, Schemas extends XSchema[], Result extends unknown = unknown> = (Schemas extends readonly [infer Left extends XSchema, ...infer Right extends XSchema[]] ? XStaticAllOf<Stack, Root, Right, Result & XStaticSchema<Stack, Root, Left>> : Result);

type XStaticAnyOf<Stack extends string[], Root extends XSchema, Schemas extends XSchema[], Result extends unknown = never> = (Schemas extends [infer Left extends XSchema, ...infer Right extends XSchema[]] ? XStaticAnyOf<Stack, Root, Right, XStaticSchema<Stack, Root, Left> | Result> : Result);

type XStaticConst<Value extends unknown> = Value;

type XStaticEnum<Values extends unknown[], Result extends unknown = never> = (Values extends [infer Left extends unknown, ...infer Right extends unknown[]] ? XStaticEnum<Right, Left | Result> : Result);

interface XElse<Else extends XSchema = XSchema> {
    else: Else;
}

interface XThen<Then extends XSchema = XSchema> {
    then: Then;
}

type XStaticIf<Stack extends string[], Root extends XSchema, Schema extends XIf, IfSchema extends XSchema, If extends unknown = XStaticSchema<Stack, Root, IfSchema>, Then extends unknown = Schema extends XThen<infer ThenSchema extends XSchema> ? XStaticSchema<Stack, Root, ThenSchema> : never, Else extends unknown = Schema extends XElse<infer ElseSchema extends XSchema> ? XStaticSchema<Stack, Root, ElseSchema> : never, IsThen extends boolean = Schema extends XThen ? true : false, IsElse extends boolean = Schema extends XElse ? true : false, Result extends unknown = ([
    IsThen,
    IsElse
] extends [true, true] ? (If & Then) | Exclude<Else, If> : [
    IsThen,
    IsElse
] extends [true, false] ? (If & Then) : [
    IsThen,
    IsElse
] extends [false, true] ? Exclude<Else, If> : unknown)> = Result;

interface XMinItems<MinItems extends number = number> {
    minItems: MinItems;
}

interface XMaxItems<MaxItems extends number = number> {
    maxItems: MaxItems;
}

interface XAdditionalItems<AdditionalItems extends XSchema = XSchema> {
    additionalItems: AdditionalItems;
}

type XBuildTuple<Size extends number, Tuple extends unknown[] = []> = (Tuple['length'] extends Size ? Tuple : XBuildTuple<Size, [...Tuple, unknown]>);
type XLessThan<Left extends number, Right extends number> = Left extends Right ? false : XBuildTuple<Left> extends [...XBuildTuple<Right>, ...infer _Rest] ? false : true;

type XWithElements<Stack extends string[], Root extends XSchema, Schemas extends XSchema[], Result extends unknown[] = []> = (Schemas extends [infer Left extends XSchema, ...infer Right extends XSchema[]] ? XWithElements<Stack, Root, Right, [...Result, XStaticSchema<Stack, Root, Left>]> : Result);
type XWithMaxItemsRemap<Elements extends unknown[], MaxItems extends number, Result extends unknown[] = []> = (Elements extends [infer Left extends unknown, ...infer Right extends unknown[]] ? XLessThan<Result['length'], MaxItems> extends true ? XWithMaxItemsRemap<Right, MaxItems, [...Result, Left]> : Result : Result);
type XWithMaxItems<Schema extends XSchema, Elements extends unknown[], Result extends unknown[] = Schema extends XMaxItems<infer MaxItems extends number> ? XWithMaxItemsRemap<Elements, MaxItems> : Elements> = Result;
type XNeedsAdditionalItems<Schema extends XSchema, Elements extends unknown[], Result extends boolean = (Schema extends XMaxItems<infer MaxItems extends number> ? XLessThan<Elements['length'], MaxItems> : true)> = Result;
type XWithMinItemsRemap<Elements extends unknown[], MinItems extends number, Result extends unknown[] = []> = (Elements extends [infer Left, ...infer Right] ? XLessThan<Result['length'], MinItems> extends true ? XWithMinItemsRemap<Right, MinItems, [...Result, Left]> : XWithMinItemsRemap<Right, MinItems, [...Result, Left?]> : Result);
type XWithMinItems<Schema extends XSchema, Values extends unknown[], MinItems extends number = Schema extends XMinItems<infer MinItems extends number> ? MinItems : 0, Result extends unknown[] = XWithMinItemsRemap<Values, MinItems>> = Result;
type XWithAdditionalItems<Stack extends string[], Root extends XSchema, Schema extends XSchema, Elements extends unknown[], Result extends unknown[] = Schema extends XAdditionalItems<infer Schema extends XSchema> ? (Schema extends true ? [...Elements, ...unknown[]] : Schema extends false ? [...Elements] : [
    ...Elements,
    ...XStaticSchema<Stack, Root, Schema>[]
]) : [...Elements, ...unknown[]]> = Result;
type XStaticElements<Stack extends string[], Root extends XSchema, Schema extends XSchema, PrefixItems extends XSchema[], WithElements extends unknown[] = XWithElements<Stack, Root, PrefixItems>, WithMaxItems extends unknown[] = XWithMaxItems<Schema, WithElements>, NeedsAdditional extends boolean = XNeedsAdditionalItems<Schema, WithMaxItems>, WithMinItems extends unknown[] = XWithMinItems<Schema, WithMaxItems>, WithAdditionalItems extends unknown[] = NeedsAdditional extends true ? XWithAdditionalItems<Stack, Root, Schema, WithMinItems> : WithMinItems> = WithAdditionalItems;

type XFromSized<Stack extends string[], Root extends XSchema, Schema extends XSchema, Items extends XSchema[]> = (XStaticElements<Stack, Root, Schema, Items>);
type XFromUnsized<Stack extends string[], Root extends XSchema, Schema extends XSchema> = (XStaticSchema<Stack, Root, Schema>[]);
type XStaticItems<Stack extends string[], Root extends XSchema, Schema extends XSchema, Items extends XSchema[] | XSchema, Result extends unknown = (Items extends XSchema[] ? XFromSized<Stack, Root, Schema, [...Items]> : Items extends XSchema ? XFromUnsized<Stack, Root, Items> : never)> = Result;

type XStaticOneOf<Stack extends string[], Root extends XSchema, Schemas extends XSchema[], Result extends unknown = never> = (Schemas extends [infer Left extends XSchema, ...infer Right extends XSchema[]] ? XStaticOneOf<Stack, Root, Right, XStaticSchema<Stack, Root, Left> | Result> : Result);

type XStaticPatternProperties<Stack extends string[], Root extends XSchema, Properties extends Record<PropertyKey, XSchema> = Record<PropertyKey, XSchema>, InferredProperties extends Record<PropertyKey, unknown> = {
    [Key in keyof Properties]: XStaticSchema<Stack, Root, Properties[Key]>;
}, EvaluatedProperties extends unknown = {
    [key: string]: InferredProperties[keyof InferredProperties];
}> = EvaluatedProperties;

type XStaticPrefixItems<Stack extends string[], Root extends XSchema, Schema extends XSchema, PrefixItems extends XSchema[], Result extends unknown[] = XStaticElements<Stack, Root, Schema, PrefixItems>> = Result;

type XIsReadonly<Schema extends XSchema> = (Schema extends {
    readOnly: true;
} ? true : Schema extends {
    '~readonly': true;
} ? true : false);
type XRequiredArray<Schema extends XSchema, Result extends PropertyKey[] = Schema extends XRequired<infer Keys extends string[]> ? Keys : []> = Result;
type XReadonlyKeys<Properties extends Record<PropertyKey, XSchema>, ReadonlyProperties extends Record<PropertyKey, unknown> = {
    [Key in keyof Properties as XIsReadonly<Properties[Key]> extends true ? Key : never]: unknown;
}, Result extends PropertyKey = keyof ReadonlyProperties> = Result;
type XRequiredKeys<Properties extends Record<PropertyKey, XSchema>, RequiredArray extends string[], Result extends PropertyKey = RequiredArray extends [] ? never : Extract<keyof Properties, RequiredArray[number]>> = Result;
type XUnknownKeys<Properties extends Record<PropertyKey, XSchema>, RequiredArray extends string[], Result extends PropertyKey = Exclude<RequiredArray[number], keyof Properties>> = Result;
type XOptionalKeys<Properties extends Record<PropertyKey, XSchema>, RequiredArray extends string[], Result extends PropertyKey = RequiredArray extends [] ? keyof Properties : Exclude<keyof Properties, RequiredArray[number]>> = Result;
type XReadonlyOptionalProperties<Stack extends string[], Root extends XSchema, OptionalKeys extends PropertyKey, Properties extends Record<PropertyKey, XSchema>> = {
    readonly [Key in Extract<keyof Properties, OptionalKeys>]?: XStaticSchema<Stack, Root, Properties[Key]>;
};
type XReadonlyRequiredProperties<Stack extends string[], Root extends XSchema, RequiredKeys extends PropertyKey, Properties extends Record<PropertyKey, XSchema>> = {
    readonly [Key in Extract<keyof Properties, RequiredKeys>]: XStaticSchema<Stack, Root, Properties[Key]>;
};
type XOptionalProperties<Stack extends string[], Root extends XSchema, OptionalKeys extends PropertyKey, Properties extends Record<PropertyKey, XSchema>> = {
    [Key in Extract<keyof Properties, OptionalKeys>]?: XStaticSchema<Stack, Root, Properties[Key]>;
};
type XRequiredProperties<Stack extends string[], Root extends XSchema, RequiredKeys extends PropertyKey, Properties extends Record<PropertyKey, XSchema>> = {
    [Key in Extract<keyof Properties, RequiredKeys>]: XStaticSchema<Stack, Root, Properties[Key]>;
};
type XUnknownProperties<UnknownKeys extends PropertyKey> = {
    [Key in UnknownKeys]: unknown;
};
type XStaticProperties<Stack extends string[], Root extends XSchema, Schema extends XSchema, Properties extends Record<PropertyKey, XSchema>, RequiredArray extends string[] = XRequiredArray<Schema>, ReadonlyKeys extends PropertyKey = XReadonlyKeys<Properties>, OptionalKeys extends PropertyKey = XOptionalKeys<Properties, RequiredArray>, RequiredKeys extends PropertyKey = XRequiredKeys<Properties, RequiredArray>, UnknownKeys extends PropertyKey = XUnknownKeys<Properties, RequiredArray>, ReadonlyOptionalProperties extends Record<PropertyKey, unknown> = XReadonlyOptionalProperties<Stack, Root, Extract<OptionalKeys, ReadonlyKeys>, Properties>, ReadonlyRequiredProperties extends Record<PropertyKey, unknown> = XReadonlyRequiredProperties<Stack, Root, Extract<RequiredKeys, ReadonlyKeys>, Properties>, OptionalProperties extends Record<PropertyKey, unknown> = XOptionalProperties<Stack, Root, Exclude<OptionalKeys, ReadonlyKeys>, Properties>, RequiredProperties extends Record<PropertyKey, unknown> = XRequiredProperties<Stack, Root, Exclude<RequiredKeys, ReadonlyKeys>, Properties>, UnknownProperties extends Record<PropertyKey, unknown> = XUnknownProperties<UnknownKeys>, Result extends Record<PropertyKey, unknown> = (ReadonlyOptionalProperties & ReadonlyRequiredProperties & OptionalProperties & RequiredProperties & UnknownProperties)> = Result;

type XStaticPropertyNames<Stack extends string[], Root extends XSchema, Schema extends XSchema, StaticKey extends unknown = XStaticSchema<Stack, Root, Schema>, Result extends Record<string, unknown> = [StaticKey] extends [PropertyKey] ? {
    [Key in StaticKey]?: unknown;
} : {}> = Result;

type TEscape0<Index extends string> = Index extends `${infer Left}~0${infer Right}` ? `${Left}~${TEscape<Right>}` : Index;
type TEscape1<Index extends string> = Index extends `${infer Left}~1${infer Right}` ? `${Left}/${TEscape<Right>}` : Index;
type TEscape<Index extends string, Escaped0 extends string = TEscape0<Index>, Escaped1 extends string = TEscape1<Escaped0>> = Escaped1;
type IndicesReduce<Pointer extends string, Result extends string[] = []> = (Pointer extends `${infer Left extends string}/${infer Right extends string}` ? Left extends '' ? IndicesReduce<Right, Result> : IndicesReduce<Right, [...Result, TEscape<Left>]> : [...Result, TEscape<Pointer>]);
type TIndices<Pointer extends string, Result extends string[] = Pointer extends '' ? [] : IndicesReduce<Pointer>> = Result;
type TResolve<Value extends unknown, Indices extends string[]> = (Indices extends [infer Left extends string, ...infer Right extends string[]] ? Left extends keyof Value ? TResolve<Value[Left], Right> : undefined : Value);
/** Type Level RFC 6901 Json Pointer Resolver */
type XPointerGet<Value extends unknown, Pointer extends string, Indices extends string[] = TIndices<Pointer>, Result extends unknown = TResolve<Value, Indices>> = Result;

type XCyclicCheck<Stack extends unknown[], MaxLength extends number, Buffer extends unknown[] = []> = (Stack extends [infer Left, ...infer Right] ? Buffer['length'] extends MaxLength ? false : XCyclicCheck<Right, MaxLength, [...Buffer, Left]> : true);
type XCyclicGuard<Stack extends unknown[], Ref extends string> = (Ref extends Stack[number] ? XCyclicCheck<Stack, 2> : true);
type XNormal<Pointer extends string, Result extends string = (Pointer extends `#${infer Rest extends string}` ? Rest : Pointer)> = Result;
type XStaticRef<Stack extends string[], Root extends XSchema, Ref extends string, Normal extends string = XNormal<Ref>, Target extends unknown = XPointerGet<Root, Normal>, Schema extends XSchema = Target extends XSchema ? Target : {}, Result extends unknown = (XCyclicGuard<Stack, Ref> extends true ? XStaticSchema<[...Stack, Ref], Root, Schema> : any)> = Result;

type XStaticRequired<_Stack extends string[], _Root extends XSchema, Schema extends XSchema, Keys extends string[], Result extends Record<PropertyKey, unknown> = Schema extends XProperties ? {} : Record<Keys[number], unknown>> = Result;

type XFromTypeNames<TypeNames extends string[], Result extends unknown = never> = (TypeNames extends readonly [infer Left extends string, ...infer Right extends string[]] ? XFromTypeNames<Right, Result | XFromTypeName<Left>> : Result);
type XFromTypeName<TypeName extends string> = (TypeName extends 'object' ? object : TypeName extends 'array' ? {} : TypeName extends 'boolean' ? boolean : TypeName extends 'integer' ? number : TypeName extends 'number' ? number : TypeName extends 'null' ? null : TypeName extends 'string' ? string : TypeName extends 'bigint' ? bigint : TypeName extends 'symbol' ? symbol : TypeName extends 'undefined' ? undefined : TypeName extends 'void' ? void : TypeName extends 'asyncIterator' ? {} : TypeName extends 'constructor' ? {} : TypeName extends 'function' ? {} : TypeName extends 'iterator' ? {} : unknown);
type XStaticType<TypeName extends string[] | string> = (TypeName extends string[] ? XFromTypeNames<TypeName> : TypeName extends string ? XFromTypeName<TypeName> : unknown);

type XStaticUnevaluatedProperties<Stack extends string[], Root extends XSchema, Schema extends XSchema, Result extends Record<PropertyKey, unknown> = (Schema extends true ? {
    [key: string]: unknown;
} : Schema extends false ? {} : {
    [key: string]: XStaticSchema<Stack, Root, Schema>;
})> = Result;

type XFromKeywords<Stack extends string[], Root extends XSchema, Schema extends XSchema, Result extends unknown[] = [
    Schema extends XAdditionalProperties<infer Type extends XSchema> ? XStaticAdditionalProperties<Stack, Root, Type> : unknown,
    Schema extends XAllOf<infer Types extends XSchema[]> ? XStaticAllOf<Stack, Root, Types> : unknown,
    Schema extends XAnyOf<infer Types extends XSchema[]> ? XStaticAnyOf<Stack, Root, Types> : unknown,
    Schema extends XConst<infer Value extends unknown> ? XStaticConst<Value> : unknown,
    Schema extends XIf<infer Type extends XSchema> ? XStaticIf<Stack, Root, Schema, Type> : unknown,
    Schema extends XEnum<infer Values extends unknown[]> ? XStaticEnum<Values> : unknown,
    Schema extends XItems<infer Types extends XSchema[] | XSchema> ? XStaticItems<Stack, Root, Schema, Types> : unknown,
    Schema extends XOneOf<infer Types extends XSchema[]> ? XStaticOneOf<Stack, Root, Types> : unknown,
    Schema extends XPatternProperties<infer Properties extends Record<PropertyKey, XSchema>> ? XStaticPatternProperties<Stack, Root, Properties> : unknown,
    Schema extends XPrefixItems<infer Types extends XSchema[]> ? XStaticPrefixItems<Stack, Root, Schema, Types> : unknown,
    Schema extends XProperties<infer Properties extends Record<PropertyKey, XSchema>> ? XStaticProperties<Stack, Root, Schema, Properties> : unknown,
    Schema extends XPropertyNames<infer Type extends XSchema> ? XStaticPropertyNames<Stack, Root, Type> : unknown,
    Schema extends XRef<infer Ref extends string> ? XStaticRef<Stack, Root, Ref> : unknown,
    Schema extends XRequired<infer Keys extends string[]> ? XStaticRequired<Stack, Root, Schema, Keys> : unknown,
    Schema extends XType<infer TypeName extends string[] | string> ? XStaticType<TypeName> : unknown,
    Schema extends XUnevaluatedProperties<infer Type extends XSchema> ? XStaticUnevaluatedProperties<Stack, Root, Type> : unknown
]> = Result;
type XKeywordsIntersected<Schemas extends unknown[], Result extends unknown = unknown> = (Schemas extends [infer Left extends unknown, ...infer Right extends unknown[]] ? XKeywordsIntersected<Right, Result & Left> : Result);
type XKeywordsEvaluated<Schema extends unknown, Result extends unknown = Schema extends object ? {
    [Key in keyof Schema]: Schema[Key];
} : Schema> = Result;
type XStaticObject<Stack extends string[], Root extends XSchema, Schema extends XSchema, Keywords extends unknown[] = XFromKeywords<Stack, Root, Schema>, Intersected extends unknown = XKeywordsIntersected<Keywords>, Evaluated extends unknown = XKeywordsEvaluated<Intersected>> = Evaluated;
type XStaticBoolean<Schema extends boolean, Result extends unknown = Schema extends false ? never : unknown> = Result;
type XStaticSchema<Stack extends string[], Root extends XSchema, Schema extends XSchema, Result extends unknown = Schema extends boolean ? XStaticBoolean<Schema> : XStaticObject<Stack, Root, Schema>> = Result;

type XStatic<Value extends unknown, Schema extends XSchema = Value extends XSchema ? Value : {}, Canonical extends XSchema = XCanonical<Schema>, Result extends unknown = XStaticSchema<[], Canonical, Canonical>> = Result;

type StaticEvaluate<T> = {
    [K in keyof T]: T[K];
} & {};
type StaticDirection = 'Encode' | 'Decode';
type StaticType<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Type extends TSchema> = (Type extends TCodec<infer Type extends TSchema, infer Decoded extends unknown> ? StaticCodec<Direction, Context, This, Type, Decoded> : Type extends TAny ? StaticAny : Type extends TArray<infer Items extends TSchema> ? StaticArray<Direction, Context, This, Type, Items> : Type extends TBigInt$1 ? StaticBigInt : Type extends TBoolean ? StaticBoolean : Type extends TConstructor<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? StaticConstructor<Direction, Context, This, Parameters, ReturnType> : Type extends TEnum<infer Values extends TEnumValue[]> ? StaticEnum<Values> : Type extends TFunction<infer Parameters extends TSchema[], infer ReturnType extends TSchema> ? StaticFunction<Direction, Context, This, Parameters, ReturnType> : Type extends TDependent$1<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema> ? StaticDependent<Direction, Context, This, If, Then, Else> : Type extends TInteger$1 ? StaticInteger : Type extends TIntersect<infer Types extends TSchema[]> ? StaticIntersect<Direction, Context, This, Types> : Type extends TLiteral<infer Value extends TLiteralValue> ? StaticLiteral<Value> : Type extends TNever ? StaticNever : Type extends TNull ? StaticNull : Type extends TNumber$1 ? StaticNumber : Type extends TObject<infer Properties extends TProperties> ? StaticObject<Direction, Context, This, Properties> : Type extends TRecord<infer Key extends string, infer Value extends TSchema> ? StaticRecord<Direction, Context, This, Key, Value> : Type extends TCyclic<infer Defs extends TProperties, infer Ref extends string> ? StaticCyclic<Direction, Context, This, Defs, Ref> : Type extends TRef<infer Ref extends string> ? StaticRef<Direction, Context, This, Ref> : Type extends TString$1 ? StaticString : Type extends TSymbol ? StaticSymbol : Type extends TTemplateLiteral<infer Pattern extends string> ? StaticTemplateLiteral<Pattern> : Type extends TThis ? StaticThis<Direction, Context, This> : Type extends TTuple<infer Items extends TSchema[]> ? StaticTuple<Direction, Context, This, Type, Items> : Type extends TUndefined ? StaticUndefined : Type extends TUnion<infer Types extends TSchema[]> ? StaticUnion<Direction, Context, This, Types> : Type extends TUnknown ? StaticUnknown : Type extends TUnsafe<infer Type extends unknown> ? StaticUnsafe<Type> : Type extends TVoid ? StaticVoid : XStatic<Type>);
type StaticNoInfer<Type> = [Type][Type extends unknown ? 0 : never];
/** Infers a static type from a TypeBox type using Parse logic. */
type StaticParse<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;
/** Infers a static type from a TypeBox type using Decode logic. */
type StaticDecode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Decode', Context, {}, Type>> = StaticNoInfer<Result>;
/** Infers a static type from a TypeBox type using Encode logic. */
type StaticEncode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;
/** Infers a static type from a TypeBox type. */
type Static<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;

type ReadonlyOptionalKeys<Properties extends TProperties, Result extends PropertyKey = {
    [Key in keyof Properties]: Properties[Key] extends TReadonly$1<TSchema> ? (Properties[Key] extends TOptional<Properties[Key]> ? Key : never) : never;
}[keyof Properties]> = Result;
type ReadonlyKeys<Properties extends TProperties, Result extends PropertyKey = {
    [Key in keyof Properties]: Properties[Key] extends TReadonly$1<TSchema> ? (Properties[Key] extends TOptional<Properties[Key]> ? never : Key) : never;
}[keyof Properties]> = Result;
type OptionalKeys<Properties extends TProperties, Result extends PropertyKey = {
    [Key in keyof Properties]: Properties[Key] extends TOptional<TSchema> ? (Properties[Key] extends TReadonly$1<Properties[Key]> ? never : Key) : never;
}[keyof Properties]> = Result;
type RequiredKeys<Properties extends TProperties, Result extends PropertyKey = keyof Omit<Properties, ReadonlyOptionalKeys<Properties> | ReadonlyKeys<Properties> | OptionalKeys<Properties>>> = Result;
type StaticPropertiesWithModifiers<Properties extends TProperties, PropertiesWithoutModifiers extends Record<PropertyKey, unknown>> = StaticEvaluate<Readonly<Partial<Pick<PropertiesWithoutModifiers, ReadonlyOptionalKeys<Properties>>>> & Readonly<Pick<PropertiesWithoutModifiers, ReadonlyKeys<Properties>>> & Partial<Pick<PropertiesWithoutModifiers, OptionalKeys<Properties>>> & Required<Pick<PropertiesWithoutModifiers, RequiredKeys<Properties>>>>;
type StaticPropertiesWithoutModifiers<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Properties extends TProperties, Result extends Record<PropertyKey, unknown> = {
    [Key in keyof Properties]: StaticType<Direction, Context, This, Properties[Key]>;
}> = Result;
type StaticProperties<Direction extends StaticDirection, Context extends TProperties, This extends TProperties, Properties extends TProperties, PropertiesWithoutModifiers extends Record<PropertyKey, unknown> = StaticPropertiesWithoutModifiers<Direction, Context, This, Properties>, PropertiesWithModifiers extends Record<PropertyKey, unknown> = StaticPropertiesWithModifiers<Properties, PropertiesWithoutModifiers>, Result extends Record<PropertyKey, unknown> = {
    [Key in keyof PropertiesWithModifiers]: PropertiesWithModifiers[Key];
}> = Result;
/** Represents a Record<PropertyKey, TSchema> structure. */
interface TProperties extends TSchema {
    [key: PropertyKey]: TSchema;
}
/** Creates a RequiredArray derived from the given TProperties value. */
type TRequiredArray<Properties extends TProperties, RequiredProperties extends TProperties = {
    [Key in keyof Properties as Properties[Key] extends TOptional<Properties[Key]> ? never : Key]: Properties[Key];
}, RequiredKeys extends string[] = TUnionToTuple<Extract<keyof RequiredProperties, string>>, Result extends string[] | undefined = RequiredKeys extends [] ? undefined : RequiredKeys> = Result;
type TKeyToString<Key extends number | string> = `${Key}`;
/** Extracts a tuple of keys from a TProperties value. */
type TPropertyKeys<Properties extends TProperties, ExtractKey extends number | string = Extract<keyof Properties, number | string>, StringKey extends string = TKeyToString<ExtractKey>, Result extends string[] = TUnionToTuple<StringKey>> = Result;
type TPropertyValuesReduce<Properties extends TProperties, Keys extends string[], Result extends TSchema[] = []> = Keys extends [infer Left extends string, ...infer Right extends string[]] ? Left extends keyof Properties ? TPropertyValuesReduce<Properties, Right, [...Result, Properties[Left]]> : TPropertyValuesReduce<Properties, Right, Result> : Result;
/** Extracts a tuple of property values from a TProperties value. */
type TPropertyValues<Properties extends TProperties, Keys extends string[] = TPropertyKeys<Properties>, Result extends TSchema[] = TPropertyValuesReduce<Properties, Keys>> = Result;

type TAddImmutableAction<Type extends TSchema, Result extends TSchema = '~immutable' extends keyof Type ? Type : TImmutable<Type>> = Result;
type TAddImmutableInstantiate<Context extends TProperties, State extends TState, Type extends TSchema, InstantiateType extends TSchema = TInstantiateType<Context, State, Type>> = TAddImmutableAction<InstantiateType>;

/** Creates a deferred AddImmutable action. */
type TAddImmutableDeferred<Type extends TSchema> = (TDeferred<'AddImmutable', [Type]>);
/** Applies an AddImmutable action to a type. */
type TAddImmutable<Type extends TSchema> = (TAddImmutableAction<Type>);

/** Creates a deferred RemoveReadonly action. */
type TRemoveReadonlyDeferred<Type extends TSchema> = (TDeferred<'RemoveReadonly', [Type]>);

/** Creates a deferred Evaluate action. */
type TEvaluateDeferred<Type extends TSchema> = (TDeferred<'Evaluate', [Type]>);
/** Applies an Evaluate action to a type. */
type TEvaluate<Type extends TSchema> = (TEvaluateAction<Type>);
/** Applies an Evaluate action to a type. */
declare function Evaluate$1<Type extends TSchema>(type: Type, options?: TSchemaOptions): TEvaluate<Type>;

/** Creates a deferred Module action. */
type TModuleDeferred<Declarations extends TProperties> = (TDeferred<'Module', [Declarations]>);
/** Creates a Module with the given declarations */
type TModule<Declarations extends TProperties> = (TModuleInstantiate<{}, TState<[], []>, Declarations>);
/** Creates a Module with the given declarations */
declare function Module<Declarations extends TProperties>(declarations: Declarations, options?: TSchemaOptions): TModule<Declarations>;

type TScriptOptions = TArrayOptions | TIntersectOptions | TNumberOptions | TObjectOptions | TStringOptions | TTupleOptions;
/** Parses a string-based TypeScript type expression into a TypeBox type. */
type TScript<Context extends TProperties, Input extends string> = (TScript$1<Input> extends [infer Type extends TSchema, string] ? TInstantiateType<Context, TState<[], []>, Type> : TNever);
/** Parses a type from a TypeScript type expression */
declare function Script<Script extends string>(input: Script): TScript<{}, Script>;
/** Parses a type from a TypeScript type expression */
declare function Script<Context extends TProperties, Script extends string>(context: Context, input: Script): TScript<Context, Script>;
/** Parses a type from a TypeScript type expression */
declare function Script<Script extends string>(input: Script, options: TScriptOptions): TScript<{}, Script>;
/** Parses a type from a TypeScript type expression */
declare function Script<Context extends TProperties, Script extends string>(context: Context, input: Script, options: TScriptOptions): TScript<Context, Script>;

declare const Type_Any: typeof Any;
declare const Type_BigInt: typeof BigInt;
declare const Type_Boolean: typeof Boolean;
declare const Type_Call: typeof Call;
declare const Type_Codec: typeof Codec;
declare const Type_Conditional: typeof Conditional;
declare const Type_Constructor: typeof Constructor;
declare const Type_ConstructorParameters: typeof ConstructorParameters;
declare const Type_Cyclic: typeof Cyclic;
type Type_DecodeBuilder<Type extends TSchema, Encoded extends unknown> = DecodeBuilder<Type, Encoded>;
declare const Type_DecodeBuilder: typeof DecodeBuilder;
declare const Type_Dependent: typeof Dependent;
type Type_EncodeBuilder<Type extends TSchema, Encoded extends unknown, Decoded extends unknown> = EncodeBuilder<Type, Encoded, Decoded>;
declare const Type_EncodeBuilder: typeof EncodeBuilder;
declare const Type_Enum: typeof Enum;
declare const Type_Extends: typeof Extends;
declare const Type_Generic: typeof Generic;
declare const Type_Identifier: typeof Identifier;
declare const Type_Immutable: typeof Immutable;
declare const Type_Index: typeof Index;
declare const Type_Infer: typeof Infer;
declare const Type_InstanceType: typeof InstanceType;
declare const Type_Instantiate: typeof Instantiate;
declare const Type_Integer: typeof Integer;
declare const Type_Interface: typeof Interface;
declare const Type_Intersect: typeof Intersect;
declare const Type_IsAny: typeof IsAny;
declare const Type_IsArray: typeof IsArray;
declare const Type_IsBigInt: typeof IsBigInt;
declare const Type_IsBoolean: typeof IsBoolean;
declare const Type_IsCall: typeof IsCall;
declare const Type_IsCodec: typeof IsCodec;
declare const Type_IsConstructor: typeof IsConstructor;
declare const Type_IsCyclic: typeof IsCyclic;
declare const Type_IsDependent: typeof IsDependent;
declare const Type_IsEnum: typeof IsEnum;
declare const Type_IsEnumValue: typeof IsEnumValue;
declare const Type_IsFunction: typeof IsFunction;
declare const Type_IsGeneric: typeof IsGeneric;
declare const Type_IsIdentifier: typeof IsIdentifier;
declare const Type_IsImmutable: typeof IsImmutable;
declare const Type_IsInfer: typeof IsInfer;
declare const Type_IsInteger: typeof IsInteger;
declare const Type_IsIntersect: typeof IsIntersect;
declare const Type_IsKind: typeof IsKind;
declare const Type_IsLiteral: typeof IsLiteral;
declare const Type_IsNever: typeof IsNever;
declare const Type_IsNull: typeof IsNull;
declare const Type_IsNumber: typeof IsNumber;
declare const Type_IsObject: typeof IsObject;
declare const Type_IsOptional: typeof IsOptional;
declare const Type_IsParameter: typeof IsParameter;
declare const Type_IsReadonly: typeof IsReadonly;
declare const Type_IsRecord: typeof IsRecord;
declare const Type_IsRef: typeof IsRef;
declare const Type_IsRefine: typeof IsRefine;
declare const Type_IsRest: typeof IsRest;
declare const Type_IsSchema: typeof IsSchema;
declare const Type_IsString: typeof IsString;
declare const Type_IsSymbol: typeof IsSymbol;
declare const Type_IsTemplateLiteral: typeof IsTemplateLiteral;
declare const Type_IsThis: typeof IsThis;
declare const Type_IsTuple: typeof IsTuple;
declare const Type_IsUndefined: typeof IsUndefined;
declare const Type_IsUnion: typeof IsUnion;
declare const Type_IsUnknown: typeof IsUnknown;
declare const Type_IsUnsafe: typeof IsUnsafe;
declare const Type_IsVoid: typeof IsVoid;
declare const Type_KeyOf: typeof KeyOf;
declare const Type_Literal: typeof Literal;
declare const Type_Mapped: typeof Mapped;
declare const Type_Module: typeof Module;
declare const Type_Never: typeof Never;
declare const Type_NonNullable: typeof NonNullable;
declare const Type_Null: typeof Null;
declare const Type_Number: typeof Number;
declare const Type_Optional: typeof Optional;
declare const Type_Parameter: typeof Parameter;
declare const Type_Parameters: typeof Parameters;
declare const Type_ReadonlyObject: typeof ReadonlyObject;
declare const Type_ReadonlyType: typeof ReadonlyType;
declare const Type_RecordKey: typeof RecordKey;
declare const Type_RecordPattern: typeof RecordPattern;
declare const Type_RecordValue: typeof RecordValue;
declare const Type_Ref: typeof Ref;
declare const Type_Refine: typeof Refine;
declare const Type_Rest: typeof Rest;
declare const Type_Script: typeof Script;
type Type_Static<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = Static<Type, Context, Result>;
type Type_StaticDecode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Decode', Context, {}, Type>> = StaticDecode<Type, Context, Result>;
type Type_StaticEncode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticEncode<Type, Context, Result>;
type Type_StaticParse<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticParse<Type, Context, Result>;
declare const Type_String: typeof String;
declare const Type_Symbol: typeof Symbol;
type Type_TAny = TAny;
type Type_TArray<Type extends TSchema = TSchema> = TArray<Type>;
type Type_TArrayOptions = TArrayOptions;
type Type_TBoolean = TBoolean;
type Type_TCall<Target extends TSchema = TSchema, Arguments extends TSchema[] = TSchema[]> = TCall<Target, Arguments>;
type Type_TCapitalize<Type extends TSchema> = TCapitalize<Type>;
type Type_TCapitalizeDeferred<Type extends TSchema> = TCapitalizeDeferred<Type>;
type Type_TCodec<Type extends TSchema = TSchema, Decoded extends unknown = unknown> = TCodec<Type, Decoded>;
type Type_TConditional<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = TConditional<Left, Right, True, False>;
type Type_TConditionalDeferred<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = TConditionalDeferred<Left, Right, True, False>;
type Type_TConstructor<Parameters extends TSchema[] = TSchema[], InstanceType extends TSchema = TSchema> = TConstructor<Parameters, InstanceType>;
type Type_TConstructorParameters<Type extends TSchema> = TConstructorParameters<Type>;
type Type_TConstructorParametersDeferred<Type extends TSchema> = TConstructorParametersDeferred<Type>;
type Type_TCyclic<Defs extends TProperties = TProperties, Ref extends string = string> = TCyclic<Defs, Ref>;
type Type_TEnum<Values extends TEnumValue[] = TEnumValue[]> = TEnum<Values>;
type Type_TEnumValue = TEnumValue;
type Type_TEvaluate<Type extends TSchema> = TEvaluate<Type>;
type Type_TEvaluateDeferred<Type extends TSchema> = TEvaluateDeferred<Type>;
type Type_TExclude<Left extends TSchema, Right extends TSchema> = TExclude<Left, Right>;
type Type_TExcludeDeferred<Left extends TSchema, Right extends TSchema> = TExcludeDeferred<Left, Right>;
type Type_TExtends<Inferred extends TProperties, Left extends TSchema, Right extends TSchema, CanonicalLeft extends TSchema = TCanonical<Left>, CanonicalRight extends TSchema = TCanonical<Right>> = TExtends<Inferred, Left, Right, CanonicalLeft, CanonicalRight>;
type Type_TExtract<Left extends TSchema, Right extends TSchema> = TExtract<Left, Right>;
type Type_TExtractDeferred<Left extends TSchema, Right extends TSchema> = TExtractDeferred<Left, Right>;
type Type_TFormat = TFormat;
type Type_TFunction<Parameters extends TSchema[] = TSchema[], ReturnType extends TSchema = TSchema> = TFunction<Parameters, ReturnType>;
type Type_TGeneric<Parameters extends TParameter$1[] = TParameter$1[], Expression extends TSchema = TSchema> = TGeneric<Parameters, Expression>;
type Type_TIdentifier<Name extends string = string> = TIdentifier<Name>;
type Type_TImmutable<Type extends TSchema = TSchema> = TImmutable<Type>;
type Type_TIndex<Type extends TSchema, Indexer extends TSchema> = TIndex<Type, Indexer>;
type Type_TIndexDeferred<Type extends TSchema, Indexer extends TSchema> = TIndexDeferred<Type, Indexer>;
type Type_TInfer<Name extends string = string, Extends extends TSchema = TSchema> = TInfer<Name, Extends>;
type Type_TInstanceType<Type extends TSchema> = TInstanceType<Type>;
type Type_TInstanceTypeDeferred<Type extends TSchema> = TInstanceTypeDeferred<Type>;
type Type_TInstantiate<Context extends TProperties, Type extends TSchema> = TInstantiate<Context, Type>;
type Type_TInterface<Heritage extends TSchema[], Properties extends TProperties> = TInterface<Heritage, Properties>;
type Type_TInterfaceDeferred<Heritage extends TSchema[] = TSchema[], Properties extends TProperties = TProperties> = TInterfaceDeferred<Heritage, Properties>;
type Type_TIntersect<Types extends TSchema[] = TSchema[]> = TIntersect<Types>;
type Type_TIntersectOptions = TIntersectOptions;
type Type_TKeyOf<Type extends TSchema> = TKeyOf<Type>;
type Type_TKeyOfDeferred<Type extends TSchema> = TKeyOfDeferred<Type>;
type Type_TLiteral<Value extends TLiteralValue = TLiteralValue> = TLiteral<Value>;
type Type_TLiteralValue = TLiteralValue;
type Type_TLowercase<Type extends TSchema> = TLowercase<Type>;
type Type_TLowercaseDeferred<Type extends TSchema> = TLowercaseDeferred<Type>;
type Type_TMapped<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = TMapped<Identifier, Type, As, Property>;
type Type_TMappedDeferred<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = TMappedDeferred<Identifier, Type, As, Property>;
type Type_TModule<Declarations extends TProperties> = TModule<Declarations>;
type Type_TModuleDeferred<Declarations extends TProperties> = TModuleDeferred<Declarations>;
type Type_TNever = TNever;
type Type_TNonNullable<Type extends TSchema> = TNonNullable<Type>;
type Type_TNonNullableDeferred<Type extends TSchema> = TNonNullableDeferred<Type>;
type Type_TNull = TNull;
type Type_TNumberOptions = TNumberOptions;
type Type_TObject<Properties extends TProperties = TProperties> = TObject<Properties>;
type Type_TObjectOptions = TObjectOptions;
type Type_TOmit<Type extends TSchema, Indexer extends TSchema> = TOmit<Type, Indexer>;
type Type_TOmitDeferred<Type extends TSchema, Indexer extends TSchema> = TOmitDeferred<Type, Indexer>;
type Type_TOptional<Type extends TSchema = TSchema> = TOptional<Type>;
type Type_TParameters<Type extends TSchema> = TParameters<Type>;
type Type_TParametersDeferred<Type extends TSchema> = TParametersDeferred<Type>;
type Type_TPartial<Type extends TSchema> = TPartial<Type>;
type Type_TPartialDeferred<Type extends TSchema> = TPartialDeferred<Type>;
type Type_TPick<Type extends TSchema, Indexer extends TSchema> = TPick<Type, Indexer>;
type Type_TPickDeferred<Type extends TSchema, Indexer extends TSchema> = TPickDeferred<Type, Indexer>;
type Type_TProperties = TProperties;
type Type_TReadonlyObject<Type extends TSchema> = TReadonlyObject<Type>;
type Type_TReadonlyObjectDeferred<Type extends TSchema> = TReadonlyObjectDeferred<Type>;
type Type_TRecord<Key extends string = string, Value extends TSchema = TSchema> = TRecord<Key, Value>;
type Type_TRecordKey<Type extends TRecord, Pattern extends string = TRecordPattern<Type>, Result extends TSchema = TRecordPatternToType<Pattern>> = TRecordKey<Type, Pattern, Result>;
type Type_TRecordPattern<Type extends TRecord, Result extends string = Extract<keyof Type['patternProperties'], string>> = TRecordPattern<Type, Result>;
type Type_TRecordValue<Type extends TRecord, Result extends TSchema = Type['patternProperties'][TRecordPattern<Type>]> = TRecordValue<Type, Result>;
type Type_TRef<Ref extends string = string> = TRef<Ref>;
type Type_TRefine<Type extends TSchema = TSchema> = TRefine<Type>;
type Type_TRefineCheckCallback<Value extends unknown = unknown> = TRefineCheckCallback<Value>;
type Type_TRefineErrorCallback<Value extends unknown = unknown> = TRefineErrorCallback<Value>;
type Type_TRefinement<Value extends unknown = unknown> = TRefinement<Value>;
type Type_TRequired<Type extends TSchema> = TRequired<Type>;
type Type_TRequiredArray<Properties extends TProperties, RequiredProperties extends TProperties = {
    [Key in keyof Properties as Properties[Key] extends TOptional<Properties[Key]> ? never : Key]: Properties[Key];
}, RequiredKeys extends string[] = TUnionToTuple<Extract<keyof RequiredProperties, string>>, Result extends string[] | undefined = RequiredKeys extends [] ? undefined : RequiredKeys> = TRequiredArray<Properties, RequiredProperties, RequiredKeys, Result>;
type Type_TRequiredDeferred<Type extends TSchema> = TRequiredDeferred<Type>;
type Type_TRest<Type extends TSchema = TSchema> = TRest<Type>;
type Type_TReturnType<Type extends TSchema> = TReturnType<Type>;
type Type_TReturnTypeDeferred<Type extends TSchema> = TReturnTypeDeferred<Type>;
type Type_TSchema = TSchema;
type Type_TSchemaOptions = TSchemaOptions;
type Type_TScript<Context extends TProperties, Input extends string> = TScript<Context, Input>;
type Type_TStringOptions = TStringOptions;
type Type_TSymbol = TSymbol;
type Type_TTemplateLiteral<Pattern extends string = string> = TTemplateLiteral<Pattern>;
type Type_TThis = TThis;
type Type_TTuple<Types extends TSchema[] = TSchema[]> = TTuple<Types>;
type Type_TTupleOptions = TTupleOptions;
type Type_TUncapitalize<Type extends TSchema> = TUncapitalize<Type>;
type Type_TUncapitalizeDeferred<Type extends TSchema> = TUncapitalizeDeferred<Type>;
type Type_TUndefined = TUndefined;
type Type_TUnion<Types extends TSchema[] = TSchema[]> = TUnion<Types>;
type Type_TUnknown = TUnknown;
type Type_TUnsafe<Type extends unknown = unknown> = TUnsafe<Type>;
type Type_TUppercase<Type extends TSchema> = TUppercase<Type>;
type Type_TUppercaseDeferred<Type extends TSchema> = TUppercaseDeferred<Type>;
type Type_TVoid = TVoid;
type Type_TWith<Type extends TSchema, Options extends TSchema> = TWith<Type, Options>;
declare const Type_TemplateLiteral: typeof TemplateLiteral;
declare const Type_This: typeof This;
declare const Type_Tuple: typeof Tuple;
declare const Type_Undefined: typeof Undefined;
declare const Type_Union: typeof Union;
declare const Type_Unknown: typeof Unknown;
declare const Type_Unsafe: typeof Unsafe;
declare const Type_Void: typeof Void;
declare const Type_With: typeof With;
declare namespace Type {
  export { Type_Any as Any, _Array_ as Array, Type_BigInt as BigInt, Type_Boolean as Boolean, Type_Call as Call, Capitalize$1 as Capitalize, Type_Codec as Codec, Type_Conditional as Conditional, Type_Constructor as Constructor, Type_ConstructorParameters as ConstructorParameters, Type_Cyclic as Cyclic, Decode$1 as Decode, Type_DecodeBuilder as DecodeBuilder, Type_Dependent as Dependent, Encode$1 as Encode, Type_EncodeBuilder as EncodeBuilder, Type_Enum as Enum, Evaluate$1 as Evaluate, Exclude$1 as Exclude, Type_Extends as Extends, result_d as ExtendsResult, Extract$1 as Extract, _Function_ as Function, Type_Generic as Generic, Type_Identifier as Identifier, Type_Immutable as Immutable, Type_Index as Index, Type_Infer as Infer, Type_InstanceType as InstanceType, Type_Instantiate as Instantiate, Type_Integer as Integer, Type_Interface as Interface, Type_Intersect as Intersect, Type_IsAny as IsAny, Type_IsArray as IsArray, Type_IsBigInt as IsBigInt, Type_IsBoolean as IsBoolean, Type_IsCall as IsCall, Type_IsCodec as IsCodec, Type_IsConstructor as IsConstructor, Type_IsCyclic as IsCyclic, Type_IsDependent as IsDependent, Type_IsEnum as IsEnum, Type_IsEnumValue as IsEnumValue, Type_IsFunction as IsFunction, Type_IsGeneric as IsGeneric, Type_IsIdentifier as IsIdentifier, Type_IsImmutable as IsImmutable, Type_IsInfer as IsInfer, Type_IsInteger as IsInteger, Type_IsIntersect as IsIntersect, Type_IsKind as IsKind, Type_IsLiteral as IsLiteral, Type_IsNever as IsNever, Type_IsNull as IsNull, Type_IsNumber as IsNumber, Type_IsObject as IsObject, Type_IsOptional as IsOptional, Type_IsParameter as IsParameter, Type_IsReadonly as IsReadonly, Type_IsRecord as IsRecord, Type_IsRef as IsRef, Type_IsRefine as IsRefine, Type_IsRest as IsRest, Type_IsSchema as IsSchema, Type_IsString as IsString, Type_IsSymbol as IsSymbol, Type_IsTemplateLiteral as IsTemplateLiteral, Type_IsThis as IsThis, Type_IsTuple as IsTuple, Type_IsUndefined as IsUndefined, Type_IsUnion as IsUnion, Type_IsUnknown as IsUnknown, Type_IsUnsafe as IsUnsafe, Type_IsVoid as IsVoid, Type_KeyOf as KeyOf, Type_Literal as Literal, Lowercase$1 as Lowercase, Type_Mapped as Mapped, Type_Module as Module, Type_Never as Never, Type_NonNullable as NonNullable, Type_Null as Null, Type_Number as Number, _Object_ as Object, Omit$1 as Omit, Type_Optional as Optional, Type_Parameter as Parameter, Type_Parameters as Parameters, Partial$1 as Partial, Pick$1 as Pick, Readonly$1 as Readonly, Type_ReadonlyObject as ReadonlyObject, Type_ReadonlyType as ReadonlyType, Record$1 as Record, Type_RecordKey as RecordKey, Type_RecordPattern as RecordPattern, Type_RecordValue as RecordValue, Type_Ref as Ref, Type_Refine as Refine, Required$1 as Required, Type_Rest as Rest, ReturnType$1 as ReturnType, Type_Script as Script, Type_String as String, Type_Symbol as Symbol, Type_TemplateLiteral as TemplateLiteral, Type_This as This, Type_Tuple as Tuple, Uncapitalize$1 as Uncapitalize, Type_Undefined as Undefined, Type_Union as Union, Type_Unknown as Unknown, Type_Unsafe as Unsafe, Uppercase$1 as Uppercase, Type_Void as Void, Type_With as With };
  export type { Type_Static as Static, Type_StaticDecode as StaticDecode, Type_StaticEncode as StaticEncode, Type_StaticParse as StaticParse, Type_TAny as TAny, Type_TArray as TArray, Type_TArrayOptions as TArrayOptions, TBigInt$1 as TBigInt, Type_TBoolean as TBoolean, Type_TCall as TCall, Type_TCapitalize as TCapitalize, Type_TCapitalizeDeferred as TCapitalizeDeferred, Type_TCodec as TCodec, Type_TConditional as TConditional, Type_TConditionalDeferred as TConditionalDeferred, Type_TConstructor as TConstructor, Type_TConstructorParameters as TConstructorParameters, Type_TConstructorParametersDeferred as TConstructorParametersDeferred, Type_TCyclic as TCyclic, TDependent$1 as TDependent, Type_TEnum as TEnum, Type_TEnumValue as TEnumValue, Type_TEvaluate as TEvaluate, Type_TEvaluateDeferred as TEvaluateDeferred, Type_TExclude as TExclude, Type_TExcludeDeferred as TExcludeDeferred, Type_TExtends as TExtends, Type_TExtract as TExtract, Type_TExtractDeferred as TExtractDeferred, Type_TFormat as TFormat, Type_TFunction as TFunction, Type_TGeneric as TGeneric, Type_TIdentifier as TIdentifier, Type_TImmutable as TImmutable, Type_TIndex as TIndex, Type_TIndexDeferred as TIndexDeferred, Type_TInfer as TInfer, Type_TInstanceType as TInstanceType, Type_TInstanceTypeDeferred as TInstanceTypeDeferred, Type_TInstantiate as TInstantiate, TInteger$1 as TInteger, Type_TInterface as TInterface, Type_TInterfaceDeferred as TInterfaceDeferred, Type_TIntersect as TIntersect, Type_TIntersectOptions as TIntersectOptions, Type_TKeyOf as TKeyOf, Type_TKeyOfDeferred as TKeyOfDeferred, Type_TLiteral as TLiteral, Type_TLiteralValue as TLiteralValue, Type_TLowercase as TLowercase, Type_TLowercaseDeferred as TLowercaseDeferred, Type_TMapped as TMapped, Type_TMappedDeferred as TMappedDeferred, Type_TModule as TModule, Type_TModuleDeferred as TModuleDeferred, Type_TNever as TNever, Type_TNonNullable as TNonNullable, Type_TNonNullableDeferred as TNonNullableDeferred, Type_TNull as TNull, TNumber$1 as TNumber, Type_TNumberOptions as TNumberOptions, Type_TObject as TObject, Type_TObjectOptions as TObjectOptions, Type_TOmit as TOmit, Type_TOmitDeferred as TOmitDeferred, Type_TOptional as TOptional, TParameter$1 as TParameter, Type_TParameters as TParameters, Type_TParametersDeferred as TParametersDeferred, Type_TPartial as TPartial, Type_TPartialDeferred as TPartialDeferred, Type_TPick as TPick, Type_TPickDeferred as TPickDeferred, Type_TProperties as TProperties, TReadonly$1 as TReadonly, Type_TReadonlyObject as TReadonlyObject, Type_TReadonlyObjectDeferred as TReadonlyObjectDeferred, Type_TRecord as TRecord, Type_TRecordKey as TRecordKey, Type_TRecordPattern as TRecordPattern, Type_TRecordValue as TRecordValue, Type_TRef as TRef, Type_TRefine as TRefine, Type_TRefineCheckCallback as TRefineCheckCallback, Type_TRefineErrorCallback as TRefineErrorCallback, Type_TRefinement as TRefinement, Type_TRequired as TRequired, Type_TRequiredArray as TRequiredArray, Type_TRequiredDeferred as TRequiredDeferred, Type_TRest as TRest, Type_TReturnType as TReturnType, Type_TReturnTypeDeferred as TReturnTypeDeferred, Type_TSchema as TSchema, Type_TSchemaOptions as TSchemaOptions, Type_TScript as TScript, TString$1 as TString, Type_TStringOptions as TStringOptions, Type_TSymbol as TSymbol, Type_TTemplateLiteral as TTemplateLiteral, Type_TThis as TThis, Type_TTuple as TTuple, Type_TTupleOptions as TTupleOptions, Type_TUncapitalize as TUncapitalize, Type_TUncapitalizeDeferred as TUncapitalizeDeferred, Type_TUndefined as TUndefined, Type_TUnion as TUnion, Type_TUnknown as TUnknown, Type_TUnsafe as TUnsafe, Type_TUppercase as TUppercase, Type_TUppercaseDeferred as TUppercaseDeferred, Type_TVoid as TVoid, Type_TWith as TWith };
}

type TValidationError = TAdditionalPropertiesError | TAnyOfError | TBooleanError | TConstError | TContainsError | TDependenciesError | TDependentRequiredError | TEnumError | TExclusiveMaximumError | TExclusiveMinimumError | TFormatError | TIfError | TMaximumError | TMaxItemsError | TMaxLengthError | TMaxPropertiesError | TMinimumError | TMinItemsError | TMinLengthError | TMinPropertiesError | TMultipleOfError | TNotError | TOneOfError | TPatternError | TPropertyNamesError | TRefineError | TRequiredError | TTypeError | TUnevaluatedItemsError | TUnevaluatedPropertiesError | TUniqueItemsError;
type TLocalizedValidationError = TValidationError & {
    message: string;
};
type TLocalizedValidationMessageCallback = (error: TValidationError) => string;
interface TValidationErrorBase {
    keyword: string;
    schemaPath: string;
    instancePath: string;
    params: object;
}
interface TAdditionalPropertiesError extends TValidationErrorBase {
    keyword: 'additionalProperties';
    params: {
        additionalProperties: string[];
    };
}
interface TAnyOfError extends TValidationErrorBase {
    keyword: 'anyOf';
    params: {};
}
interface TBooleanError extends TValidationErrorBase {
    keyword: 'boolean';
    params: {};
}
interface TConstError extends TValidationErrorBase {
    keyword: 'const';
    params: {
        allowedValue: unknown;
    };
}
interface TContainsError extends TValidationErrorBase {
    keyword: 'contains';
    params: {
        minContains: number;
        maxContains?: number;
    };
}
interface TDependenciesError extends TValidationErrorBase {
    keyword: 'dependencies';
    params: {
        property: string;
        dependencies: string[];
    };
}
interface TDependentRequiredError extends TValidationErrorBase {
    keyword: 'dependentRequired';
    params: {
        property: string;
        dependencies: string[];
    };
}
interface TEnumError extends TValidationErrorBase {
    keyword: 'enum';
    params: {
        allowedValues: unknown[];
    };
}
interface TExclusiveMaximumError extends TValidationErrorBase {
    keyword: 'exclusiveMaximum';
    params: {
        comparison: '<';
        limit: number | bigint;
    };
}
interface TExclusiveMinimumError extends TValidationErrorBase {
    keyword: 'exclusiveMinimum';
    params: {
        comparison: '>';
        limit: number | bigint;
    };
}
interface TFormatError extends TValidationErrorBase {
    keyword: 'format';
    params: {
        format: string;
    };
}
interface TIfError extends TValidationErrorBase {
    keyword: 'if';
    params: {
        failingKeyword: 'then' | 'else';
    };
}
interface TMaximumError extends TValidationErrorBase {
    keyword: 'maximum';
    params: {
        comparison: '<=';
        limit: number | bigint;
    };
}
interface TMaxItemsError extends TValidationErrorBase {
    keyword: 'maxItems';
    params: {
        limit: number;
    };
}
interface TMaxLengthError extends TValidationErrorBase {
    keyword: 'maxLength';
    params: {
        limit: number;
    };
}
interface TMaxPropertiesError extends TValidationErrorBase {
    keyword: 'maxProperties';
    params: {
        limit: number;
    };
}
interface TMinItemsError extends TValidationErrorBase {
    keyword: 'minItems';
    params: {
        limit: number;
    };
}
interface TMinLengthError extends TValidationErrorBase {
    keyword: 'minLength';
    params: {
        limit: number;
    };
}
interface TMinPropertiesError extends TValidationErrorBase {
    keyword: 'minProperties';
    params: {
        limit: number;
    };
}
interface TMultipleOfError extends TValidationErrorBase {
    keyword: 'multipleOf';
    params: {
        multipleOf: number | bigint;
    };
}
interface TMinimumError extends TValidationErrorBase {
    keyword: 'minimum';
    params: {
        comparison: '>=';
        limit: number | bigint;
    };
}
interface TMinimumError extends TValidationErrorBase {
    keyword: 'minimum';
    params: {
        comparison: '>=';
        limit: number | bigint;
    };
}
interface TNotError extends TValidationErrorBase {
    keyword: 'not';
    params: {};
}
interface TOneOfError extends TValidationErrorBase {
    keyword: 'oneOf';
    params: {
        passingSchemas: number[];
    };
}
interface TPatternError extends TValidationErrorBase {
    keyword: 'pattern';
    params: {
        pattern: string | RegExp;
    };
}
interface TPropertyNamesError extends TValidationErrorBase {
    keyword: 'propertyNames';
    params: {
        propertyNames: string[];
    };
}
interface TRefineError extends TValidationErrorBase {
    keyword: '~refine';
    params: {
        index: number;
        message: string;
    };
}
interface TRequiredError extends TValidationErrorBase {
    keyword: 'required';
    params: {
        requiredProperties: string[];
    };
}
interface TTypeError extends TValidationErrorBase {
    keyword: 'type';
    params: {
        type: string | string[];
    };
}
interface TUnevaluatedItemsError extends TValidationErrorBase {
    keyword: 'unevaluatedItems';
    params: {
        unevaluatedItems: number[];
    };
}
interface TUnevaluatedPropertiesError extends TValidationErrorBase {
    keyword: 'unevaluatedProperties';
    params: {
        unevaluatedProperties: PropertyKey[];
    };
}
interface TUniqueItemsError extends TValidationErrorBase {
    keyword: 'uniqueItems';
    params: {
        duplicateItems: number[];
    };
}

/** Asserts the a value matches the given type. This function returns a TypeScript type asserts predicate and will throw AssertError if value does not match. */
declare function Assert<const Type extends TSchema>(type: Type, value: unknown): asserts value is Static<Type>;
/** Asserts the a value matches the given type. This function returns a TypeScript type asserts predicate and will throw AssertError if value does not match. */
declare function Assert<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): asserts value is Static<Type, Context>;

/** Checks a value matches the provided type. */
declare function Check<const Type extends TSchema>(type: Type, value: unknown): value is Static<Type>;
/** Checks a value matches the provided type. */
declare function Check<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): value is Static<Type, Context>;

/**
 * Cleans a value by removing non-evaluated properties and elements as derived from the provided type.
 * This function returns unknown so callers should Check the return value before use. This function
 * mutates the provided value. If mutation is not wanted, you should Clone the value before passing
 * to this function.
 */
declare function Clean(type: TSchema, value: unknown): unknown;
/**
 * Cleans a value by removing non-evaluated properties and elements as derived from the provided type.
 * This function returns unknown so callers should Check the return value before use. This function
 * mutates the provided value. If mutation is not wanted, you should Clone the value before passing
 * to this function.
 */
declare function Clean(context: TProperties, type: TSchema, value: unknown): unknown;

/**
 * Returns a deep Clone of the given value. This function is similar to `structuredClone()`,
 * but also supports deep cloning `Map`, `Set`, and `TypeArray` instances. This function can also be used
 * to clone TypeBox types while retaining their enumerable and non-enumerable properties.
 */
declare function Clone<Value extends unknown = unknown>(value: Value): Value;

/** Decodes a value with the given type. */
declare function Decode<const Type extends TSchema>(type: Type, value: unknown): StaticDecode<Type>;
/** Decodes a value with the given type. */
declare function Decode<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): StaticDecode<Type, Context>;

/** Encodes a value with the given type. */
declare function Encode<const Type extends TSchema>(type: Type, value: unknown): StaticEncode<Type>;
/** Encodes a value with the given type. */
declare function Encode<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): StaticEncode<Type, Context>;

/** Returns true if this type contains a Codec */
declare function HasCodec(context: TProperties, type: TSchema): boolean;
/** Returns true if this type contains a Codec */
declare function HasCodec(type: TSchema): boolean;

/**
 * Converts a value to the given type, coercing interior values if a reasonable conversion is possible. This
 * function returns unknown so callers should Check the return value before use. This function mutates the
 * provided value. If mutation is not wanted, you should Clone the value before passing to this function.
 */
declare function Convert(context: TProperties, type: TSchema, value: unknown): unknown;
/**
 * Converts a value to the given type, coercing interior values if a reasonable conversion is possible. This
 * function returns unknown so callers should Check the return value before use. This function mutates the
 * provided value. If mutation is not wanted, you should Clone the value before passing to this function.
 */
declare function Convert(type: TSchema, value: unknown): unknown;

/** Creates a value from the provided type. This function will use `default` annotations if present. */
declare function Create<const Type extends TSchema>(type: Type): Static<Type>;
/** Creates a value from the provided type. This function will use `default` annotations if present. */
declare function Create<const Context extends TProperties, Type extends TSchema>(context: Context, type: Type): Static<Type, Context>;

/** Returns an array of validation errors for the given value. */
declare function Errors<Type extends TSchema>(type: Type, value: unknown): TLocalizedValidationError[];
/** Returns an array of validation errors for the given value. */
declare function Errors<Context extends TProperties, Type extends TSchema>(context: Context, type: Type, value: unknown): TLocalizedValidationError[];

/**
 * Patches missing properties on the value using default annotations specified on the provided type. This
 * function returns unknown so callers should Check the return value before use. This function mutates the
 * provided value. If mutation is not wanted, you should Clone the value before passing to this function.
 */
declare function Default(type: TSchema, value: unknown): unknown;
/**
 * Patches missing properties on the value using default annotations specified on the provided type. This
 * function returns unknown so callers should Check the return value before use. This function mutates the
 * provided value. If mutation is not wanted, you should Clone the value before passing to this function.
 */
declare function Default(context: TProperties, type: TSchema, value: unknown): unknown;

/** Returns true if left and right values are structurally equal */
declare function Equal(left: unknown, right: unknown): boolean;

/**
 * Computes a unique 64-bit hash of the specified value and returns the hex string representation. This
 * function internally uses a non-cryptographic FNV1A64 algorithm for hashing. Hashing is implemented
 * via structural traversal of the value.
 */
declare function Hash$1(value: unknown): string;

/**  Parses a value with the given type. */
declare function Parse<const Type extends TSchema>(type: Type, value: unknown): StaticParse<Type>;
/**  Parses a value with the given type. */
declare function Parse<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): StaticParse<Type, Context>;

declare const Insert: TObject<{
    type: TLiteral<'insert'>;
    path: TString$1;
    value: TUnknown;
}>;
declare const Update: TObject<{
    type: TLiteral<'update'>;
    path: TString$1;
    value: TUnknown;
}>;
declare const Delete$1: TObject<{
    type: TLiteral<'delete'>;
    path: TString$1;
}>;
type TEdit = Static<typeof Edit>;
declare const Edit: TUnion<[
    typeof Insert,
    typeof Update,
    typeof Delete$1
]>;

/**
 * Generates a sequence of Edit commands to transform the current value into the next value.
 * These commands can be serialized and sent over a network to synchronize a remote
 * value, applied with Patch, or tested with Hash. Edit commands should be treated as
 * opaque data structures; TypeBox may enhance this functionality in the future to
 * support full operational transformation and may change the commands. Do not apply
 * any logic directly to the command structures.
 */
declare function Diff(current: unknown, next: unknown): TEdit[];

/**
 * Applies a sequence of Edit commands to a current value, producing a new value that incorporates
 * all edits. This function returns unknown so callers should Check the return value before use.
 * This function mutates the provided value. If mutation is not wanted, you should Clone the value
 * before passing to this function.
 */
declare function Patch(current: unknown, edits: TEdit[]): unknown;

/** Encodes a JSON Pointer fragment */
declare function EncodeFragment(fragment: string): string;
/** Decodes a JSON Pointer fragment */
declare function DecodeFragment(fragment: string): string;
/** Returns the decoded fragments of a JSON Pointer */
declare function Fragments(pointer: string): string[];
declare function Has(value: unknown, pointer: string): boolean;
declare function Get$2(value: unknown, pointer: string): unknown;
declare function Set$2(value: unknown, pointer: string, next: unknown): unknown;
declare function Delete(value: unknown, pointer: string): unknown;

declare const index_d_DecodeFragment: typeof DecodeFragment;
declare const index_d_Delete: typeof Delete;
declare const index_d_EncodeFragment: typeof EncodeFragment;
declare const index_d_Fragments: typeof Fragments;
declare const index_d_Has: typeof Has;
type index_d_XPointerGet<Value extends unknown, Pointer extends string, Indices extends string[] = TIndices<Pointer>, Result extends unknown = TResolve<Value, Indices>> = XPointerGet<Value, Pointer, Indices, Result>;
declare namespace index_d {
  export { index_d_DecodeFragment as DecodeFragment, index_d_Delete as Delete, index_d_EncodeFragment as EncodeFragment, index_d_Fragments as Fragments, Get$2 as Get, index_d_Has as Has, Set$2 as Set };
  export type { index_d_XPointerGet as XPointerGet };
}

/**
 * Repairs a value to match the provided type. This function is intended for data migration
 * scenarios where existing values need to be migrating to an updated type. This function will
 * repair partially mismatched values by populating missing sub-properties and elements with
 * default structures derived from the type. If the value already conforms to the type, no
 * action is performed.
 */
declare function Repair<const Type extends TSchema>(type: Type, value: unknown): Static<Type>;
/**
 * Repairs a value to match the provided type. This function is intended for data migration
 * scenarios where existing values need to be migrating to an updated type. This function will
 * repair partially mismatched values by populating missing sub-properties and elements with
 * default structures derived from the type. If the value already conforms to the type, no
 * action is performed.
 */
declare function Repair<Context extends TProperties, const Type extends TSchema>(context: Context, type: Type, value: unknown): Static<Type, Context>;

declare const Value_Assert: typeof Assert;
declare const Value_Check: typeof Check;
declare const Value_Clean: typeof Clean;
declare const Value_Clone: typeof Clone;
declare const Value_Convert: typeof Convert;
declare const Value_Create: typeof Create;
declare const Value_Decode: typeof Decode;
declare const Value_Default: typeof Default;
declare const Value_Diff: typeof Diff;
declare const Value_Encode: typeof Encode;
declare const Value_Equal: typeof Equal;
declare const Value_Errors: typeof Errors;
declare const Value_HasCodec: typeof HasCodec;
declare const Value_Parse: typeof Parse;
declare const Value_Patch: typeof Patch;
declare const Value_Repair: typeof Repair;
declare namespace Value {
  export {
    Value_Assert as Assert,
    Value_Check as Check,
    Value_Clean as Clean,
    Value_Clone as Clone,
    Value_Convert as Convert,
    Value_Create as Create,
    Value_Decode as Decode,
    Value_Default as Default,
    Value_Diff as Diff,
    Value_Encode as Encode,
    Value_Equal as Equal,
    Value_Errors as Errors,
    Value_HasCodec as HasCodec,
    Hash$1 as Hash,
    Value_Parse as Parse,
    Value_Patch as Patch,
    index_d as Pointer,
    Value_Repair as Repair,
  };
}

/**
 * Match arguments for overloaded functions that use the `...args: unknown[]` pattern. Arguments
 * are parsed using argument length only.
 */
declare function Match<Result>(args: unknown[], match: Record<number, (...args: unknown[]) => unknown>): Result;

declare const arguments_d_Match: typeof Match;
declare namespace arguments_d {
  export {
    arguments_d_Match as Match,
  };
}

/** Returns true if the environment supports dynamic JavaScript evaluation */
declare function CanEvaluate(): boolean;
/**
 * Evaluates code in the current environment. This function will throw if the
 * environment Content-Security-Policy does not support `unsafe-eval`. Use the
 * Environment.CanEvaluate() to determine if the environment supports Evaluate
 * before calling this function.
 */
declare function Evaluate(...args: string[]): globalThis.Function;

declare const environment_d_CanEvaluate: typeof CanEvaluate;
declare const environment_d_Evaluate: typeof Evaluate;
declare namespace environment_d {
  export {
    environment_d_CanEvaluate as CanEvaluate,
    environment_d_Evaluate as Evaluate,
  };
}

/** Generates a FNV1A-64 non cryptographic hash of the given value */
declare function HashCode(value: unknown): bigint;
/** Generates a FNV1A-64 non cryptographic hash of the given value */
declare function Hash(value: unknown): string;

declare const hash_d_Hash: typeof Hash;
declare const hash_d_HashCode: typeof HashCode;
declare namespace hash_d {
  export {
    hash_d_Hash as Hash,
    hash_d_HashCode as HashCode,
  };
}

/** Sets the locale */
declare function Set$1(callback: TLocalizedValidationMessageCallback): void;
/** Gets the locale */
declare function Get$1(): TLocalizedValidationMessageCallback;
/** Resets the locale to `en_US` */
declare function Reset$1(): void;

/** Arabic (World) - ISO 639-1 language code 'ar' with UN M.49 region code '001' for World. */
declare function ar_001(error: TValidationError): string;

/** Bengali (Bangladesh) - ISO 639-1 language code 'bn' with ISO 3166-1 alpha-2 country code 'BD' for Bangladesh. */
declare function bn_BD(error: TValidationError): string;

/** Czech (Czech Republic) - ISO 639-1 language code 'cs' with ISO 3166-1 alpha-2 country code 'CZ' for Czech Republic. */
declare function cs_CZ(error: TValidationError): string;

/**  German (Germany) - ISO 639-1 language code 'de' with ISO 3166-1 alpha-2 country code 'DE' for Germany. */
declare function de_DE(error: TValidationError): string;

/** Greek (Greece) - ISO 639-1 language code 'el' with ISO 3166-1 alpha-2 country code 'GR' for Greece. */
declare function el_GR(error: TValidationError): string;

/** en_US: English (United States) - ISO 639-1 language code 'en' with ISO 3166-1 alpha-2 country code 'US' for United States. */
declare function en_US(error: TValidationError): string;

/** Spanish (Latin America) - ISO 639-1 language code 'es' with UN M.49 region code '419' for Latin America and the Caribbean. */
declare function es_419(error: TValidationError): string;

/** Spanish (Argentina) - ISO 639-1 language code 'es' with ISO 3166-1 alpha-2 country code 'AR' for Argentina. */
declare function es_AR(error: TValidationError): string;

/** Spanish (Spain) - ISO 639-1 language code 'es' with ISO 3166-1 alpha-2 country code 'ES' for Spain. */
declare function es_ES(error: TValidationError): string;

/**  Spanish (Mexico) - ISO 639-1 language code 'es' with ISO 3166-1 alpha-2 country code 'MX' for Mexico. */
declare function es_MX(error: TValidationError): string;

/** Persian (Iran) - ISO 639-1 language code 'fa' with ISO 3166-1 alpha-2 country code 'IR' for Iran. */
declare function fa_IR(error: TValidationError): string;

/** Filipino (Philippines) - ISO 639-1 language code 'fil' with ISO 3166-1  */
declare function fil_PH(error: TValidationError): string;

/** French (Canada) - ISO 639-1 language code 'fr' with ISO 3166-1 alpha-2 country code 'CA' for Canada. */
declare function fr_CA(error: TValidationError): string;

/** French (France) - ISO 639-1 language code 'fr' with ISO 3166-1 alpha-2 country code 'FR' for France. */
declare function fr_FR(error: TValidationError): string;

/** Hausa (Nigeria) - ISO 639-1 language code 'ha' with ISO 3166-1 alpha-2 country code 'NG' for Nigeria. */
declare function ha_NG(error: TValidationError): string;

/** Hindi (India) - ISO 639-1 language code 'hi' with ISO 3166-1 alpha-2 country code 'IN' for India. */
declare function hi_IN(error: TValidationError): string;

/** Hungarian (Hungary) - ISO 639-1 language code 'hu' with ISO 3166-1 alpha-2 country code 'HU' for Hungary. */
declare function hu_HU(error: TValidationError): string;

/** Indonesian (Indonesia) - ISO 639-1 language code 'id' with ISO 3166-1 alpha-2 country code 'ID' for Indonesia. */
declare function id_ID(error: TValidationError): string;

/** Italian (Italy) - ISO 639-1 language code 'it' with ISO 3166-1 alpha-2 country code 'IT' for Italy. */
declare function it_IT(error: TValidationError): string;

/** Japanese (Japan) - ISO 639-1 language code 'ja' with ISO 3166-1 alpha-2 country code 'JP' for Japan. */
declare function ja_JP(error: TValidationError): string;

/** Korean (South Korea) - ISO 639-1 language code 'ko' with ISO 3166-1 alpha-2 country code 'KR' for South Korea. */
declare function ko_KR(error: TValidationError): string;

/** Malay (Malaysia) - ISO 639-1 language code 'ms' with ISO 3166-1 alpha-2 country code 'MY' for Malaysia. */
declare function ms_MY(error: TValidationError): string;

/** Dutch (Netherlands) - ISO 639-1 language code 'nl' with ISO 3166-1 alpha-2 country code 'NL' for Netherlands. */
declare function nl_NL(error: TValidationError): string;

/** Polish (Poland) - ISO 639-1 language code 'pl' with ISO 3166-1 alpha-2 country code 'PL' for Poland. */
declare function pl_PL(error: TValidationError): string;

/** Portuguese (Brazil) - ISO 639-1 language code 'pt' with ISO 3166-1 alpha-2 country code 'BR' for Brazil. */
declare function pt_BR(error: TValidationError): string;

/** Portuguese (Portugal) - ISO 639-1 language code 'pt' with ISO 3166-1 alpha-2 country code 'PT' for Portugal. */
declare function pt_PT(error: TValidationError): string;

/** Romanian (Romania) - ISO 639-1 language code 'ro' with ISO 3166-1 alpha-2 country code 'RO' for Romania. */
declare function ro_RO(error: TValidationError): string;

/** Russian (Russia) - ISO 639-1 language code 'ru' with ISO 3166-1 alpha-2 country code 'RU' for Russia. */
declare function ru_RU(error: TValidationError): string;

/** Swedish (Sweden) - ISO 639-1 language code 'sv' with ISO 3166-1 alpha-2 country code 'SE' for Sweden. */
declare function sv_SE(error: TValidationError): string;

/** Swahili (Tanzania) - ISO 639-1 language code 'sw' with ISO 3166-1 alpha-2 country code 'TZ' for Tanzania (as a common representative). */
declare function sw_TZ(error: TValidationError): string;

/** Thai (Thailand) - ISO 639-1 language code 'th' with ISO 3166-1 alpha-2 country code 'TH' for Thailand. */
declare function th_TH(error: TValidationError): string;

/** Turkish (Turkey) - ISO 639-1 language code 'tr' with ISO 3166-1 alpha-2 country code 'TR' for Turkey. */
declare function tr_TR(error: TValidationError): string;

/** Ukrainian (Ukraine) - ISO 639-1 language code 'uk' with ISO 3166-1 alpha-2 country code 'UA' for Ukraine. */
declare function uk_UA(error: TValidationError): string;

/** Urdu (Pakistan) - ISO 639-1 language code 'ur' with ISO 3166-1 alpha-2 country code 'PK' for Pakistan. */
declare function ur_PK(error: TValidationError): string;

/** Vietnamese (Vietnam) - ISO 639-1 language code 'vi' with ISO 3166-1 alpha-2 country code 'VN' for Vietnam. */
declare function vi_VN(error: TValidationError): string;

/** Yoruba (Nigeria) - ISO 639-1 language code 'yo' with ISO 3166-1 alpha-2 country code 'NG' for Nigeria. */
declare function yo_NG(error: TValidationError): string;

/** Chinese (Simplified) - ISO 639-1 language code 'zh' with script code 'Hans' for Simplified Chinese. */
declare function zh_Hans(error: TValidationError): string;

/** Chinese (Traditional) - ISO 639-1 language code 'zh' with script code 'Hant' for Traditional Chinese. */
declare function zh_Hant(error: TValidationError): string;

declare const _locale_d_ar_001: typeof ar_001;
declare const _locale_d_bn_BD: typeof bn_BD;
declare const _locale_d_cs_CZ: typeof cs_CZ;
declare const _locale_d_de_DE: typeof de_DE;
declare const _locale_d_el_GR: typeof el_GR;
declare const _locale_d_en_US: typeof en_US;
declare const _locale_d_es_419: typeof es_419;
declare const _locale_d_es_AR: typeof es_AR;
declare const _locale_d_es_ES: typeof es_ES;
declare const _locale_d_es_MX: typeof es_MX;
declare const _locale_d_fa_IR: typeof fa_IR;
declare const _locale_d_fil_PH: typeof fil_PH;
declare const _locale_d_fr_CA: typeof fr_CA;
declare const _locale_d_fr_FR: typeof fr_FR;
declare const _locale_d_ha_NG: typeof ha_NG;
declare const _locale_d_hi_IN: typeof hi_IN;
declare const _locale_d_hu_HU: typeof hu_HU;
declare const _locale_d_id_ID: typeof id_ID;
declare const _locale_d_it_IT: typeof it_IT;
declare const _locale_d_ja_JP: typeof ja_JP;
declare const _locale_d_ko_KR: typeof ko_KR;
declare const _locale_d_ms_MY: typeof ms_MY;
declare const _locale_d_nl_NL: typeof nl_NL;
declare const _locale_d_pl_PL: typeof pl_PL;
declare const _locale_d_pt_BR: typeof pt_BR;
declare const _locale_d_pt_PT: typeof pt_PT;
declare const _locale_d_ro_RO: typeof ro_RO;
declare const _locale_d_ru_RU: typeof ru_RU;
declare const _locale_d_sv_SE: typeof sv_SE;
declare const _locale_d_sw_TZ: typeof sw_TZ;
declare const _locale_d_th_TH: typeof th_TH;
declare const _locale_d_tr_TR: typeof tr_TR;
declare const _locale_d_uk_UA: typeof uk_UA;
declare const _locale_d_ur_PK: typeof ur_PK;
declare const _locale_d_vi_VN: typeof vi_VN;
declare const _locale_d_yo_NG: typeof yo_NG;
declare const _locale_d_zh_Hans: typeof zh_Hans;
declare const _locale_d_zh_Hant: typeof zh_Hant;
declare namespace _locale_d {
  export {
    Get$1 as Get,
    Reset$1 as Reset,
    Set$1 as Set,
    _locale_d_ar_001 as ar_001,
    _locale_d_bn_BD as bn_BD,
    _locale_d_cs_CZ as cs_CZ,
    _locale_d_de_DE as de_DE,
    _locale_d_el_GR as el_GR,
    _locale_d_en_US as en_US,
    _locale_d_es_419 as es_419,
    _locale_d_es_AR as es_AR,
    _locale_d_es_ES as es_ES,
    _locale_d_es_MX as es_MX,
    _locale_d_fa_IR as fa_IR,
    _locale_d_fil_PH as fil_PH,
    _locale_d_fr_CA as fr_CA,
    _locale_d_fr_FR as fr_FR,
    _locale_d_ha_NG as ha_NG,
    _locale_d_hi_IN as hi_IN,
    _locale_d_hu_HU as hu_HU,
    _locale_d_id_ID as id_ID,
    _locale_d_it_IT as it_IT,
    _locale_d_ja_JP as ja_JP,
    _locale_d_ko_KR as ko_KR,
    _locale_d_ms_MY as ms_MY,
    _locale_d_nl_NL as nl_NL,
    _locale_d_pl_PL as pl_PL,
    _locale_d_pt_BR as pt_BR,
    _locale_d_pt_PT as pt_PT,
    _locale_d_ro_RO as ro_RO,
    _locale_d_ru_RU as ru_RU,
    _locale_d_sv_SE as sv_SE,
    _locale_d_sw_TZ as sw_TZ,
    _locale_d_th_TH as th_TH,
    _locale_d_tr_TR as tr_TR,
    _locale_d_uk_UA as uk_UA,
    _locale_d_ur_PK as ur_PK,
    _locale_d_vi_VN as vi_VN,
    _locale_d_yo_NG as yo_NG,
    _locale_d_zh_Hans as zh_Hans,
    _locale_d_zh_Hant as zh_Hant,
  };
}

interface TSettings {
    /**
     * Determines whether types should be instantiated as immutable using `Object.freeze(...)`.
     * This helps prevent unintended schema mutation. Enabling this option introduces a slight
     * performance overhead during instantiation.
     *
     * @default false
     */
    immutableTypes: boolean;
    /**
     * Specifies the maximum number of errors to buffer during diagnostics collection. TypeBox
     * performs exhaustive checks to gather diagnostics for invalid values, which can result in
     * excessive buffering for large or complex types. This setting limits the number of buffered
     * errors and acts as a safeguard against potential denial-of-service (DoS) attacks.
     *
     * @default 8
     */
    maxErrors: number;
    /**
     * Specifies the maximum number of errors to gather for failed Parse operations. TypeBox will
     * automatically run an error-gathering pass on failed Parses to attach diagnostics to the
     * thrown exception. This setting controls the number of errors gathered in that pass. Higher
     * values will reduce throughput on failure cases, so a maximum of 4 is recommended if more
     * errors are needed. The default setting of 1 will terminate on the first error, while a
     * setting of 0 will skip error gathering entirely.
     *
     * @default 1
     */
    maxParseErrors: number;
    /**
     * Specifies the maximum number of instantiations allowed within a top-level generic instantiation
     * context. This setting can be used to bound generic calls to a fixed count, which can be useful if
     * evaluating string-encoded types originating from untrusted sources. Setting this value to 0 will
     * disallow generics entirely, ensuring type instantiation runs linear.
     *
     * @default 128
     */
    maxInstantiationCount: number;
    /**
     * Enables or disables the use of runtime code evaluation to accelerate validation. By default,
     * TypeBox checks for `unsafe-eval` support in the environment before attempting to evaluate
     * generated code. If evaluation is not permitted, it falls back to dynamic checking. Setting
     * this to `false` disables evaluation entirely, which may be desirable in applications that
     * restrict runtime code evaluation, regardless of Content Security Policy (CSP).
     *
     * @default true
     */
    useAcceleration: boolean;
    /**
     * Enables or disables 'exactOptionalPropertyTypes' check semantics. By default, TypeScript
     * allows optional properties to be assigned 'undefined'. While this behavior differs from the
     * common interpretation of 'optional' as meaning 'key may be absent', TypeBox adopts the default
     * TypeScript semantics to remain consistent with the language. This option is provided to align
     * runtime check semantics with projects that configure 'exactOptionalPropertyTypes: true' in
     * tsconfig.json.
     *
     * @default false
     */
    exactOptionalPropertyTypes: boolean;
    /**
     * Controls whether internal compositor properties (`~kind`, `~readonly`, `~optional`) are enumerable.
     *
     * @default false
     */
    enumerableKind: boolean;
    /**
     * Controls whether TypeBox uses corrective Parse. When enabled, TypeBox will attempt to recover invalid
     * values during Parse by running a sequence of `Value.*` operations to `Convert`, `Default`, and `Clean`
     * the value, followed by a subsequent `Assert`. Enabling this option may incur significant performance
     * overhead for invalid values. It is recommended to keep this disabled in performance-sensitive
     * applications.
     *
     * @default false
     */
    correctiveParse: boolean;
    /**
     * Controls whether TypeBox sorts Union variants by specificity (narrowest first) for operations
     * that require deterministic value matching, such as Clean, Decode, and Encode. When enabled,
     * more specific types (e.g. Literal) always take precedence over broader types (e.g. String),
     * regardless of the order variants are declared.
     *
     * @default true
     */
    unionPrioritySort: boolean;
}
/** Resets system settings to defaults */
declare function Reset(): void;
/** Sets system settings */
declare function Set(options: Partial<TSettings>): void;
/** Gets current system settings */
declare function Get(): Readonly<TSettings>;

declare const settings_d_Get: typeof Get;
declare const settings_d_Reset: typeof Reset;
declare const settings_d_Set: typeof Set;
type settings_d_TSettings = TSettings;
declare namespace settings_d {
  export { settings_d_Get as Get, settings_d_Reset as Reset, settings_d_Set as Set };
  export type { settings_d_TSettings as TSettings };
}

declare namespace System {
  export {
    arguments_d as Arguments,
    environment_d as Environment,
    hash_d as Hashing,
    _locale_d as Locale,
    memory_d as Memory,
    settings_d as Settings,
  };
}

export { System, Type, Value };
