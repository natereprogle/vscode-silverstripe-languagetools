<?php
namespace SilverStripe\ORM\FieldType;

class DBDatetime
{
    /**
     * Format the date.
     *
     * @param string $format CLDR pattern
     */
    public function Format($format, ...$rest): string {}
    public function Nice(): string {}
}
